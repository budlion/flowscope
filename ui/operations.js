function installOperations() {
  const sheet=$("operations"), content=$("opContent"), status=$("opStatus");
  const tabs={attention:"待处理",insights:"效能",history:"复盘",delivery:"交付",devices:"设备",continuity:"接力"};
  const stage={success:"通过",failure:"失败",pending:"进行中",unknown:"暂无记录"};
  let tab="attention", period=7, category="",project="",currency="USD", shared=null, loading=false;
  let request=null, route=null, revision="", marked=false, latest=null, generation=0;
  let navigation=0, syncStars=false, noticeScope="", previousIssues=null, noticeTarget=null;
  const make=(tag,cls,text)=>{
    const n=scope.createElement(tag);
    if(cls)n.className=cls;
    if(text!=null)n.textContent=text;
    return n;
  };
  function button(label,fn,cls="opAction"){
    const b=make("button",cls,label);b.type="button";b.onclick=fn;return b;
  }
  function line(title,detail,value="",action=null,tone=""){
    const item=action?button("",action,"opLine"):make("div","opLine");
    const words=make("span","opWords");
    words.append(make("b","",title),make("small","",detail));
    item.append(words);
    if(value!=="")item.append(make("span","opValue "+tone,value));
    content.append(item);return item;
  }
  const heading=s=>content.append(make("h3","",s));
  const note=s=>content.append(make("p","opNote",s));
  const ledger=installLedger({make,content,line,note,heading,select,render,go:r=>focus(r.id),
    show:unit=>{currency=unit;category=project="";open("insights");}});
  const fmtTime=ms=>new Date(ms).toLocaleString("zh-CN",{month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit"});
  const span=ms=>ms>3600000?(ms/3600000).toFixed(1)+" 小时":ms>=60000?Math.round(ms/60000)+" 分钟":Math.round(ms/1000)+" 秒";
  const bytes=n=>Number.isFinite(n)?(n/1073741824).toFixed(1)+" GB":"—";
  const live=()=>cursor===null && !!rev && !review.disconnected && (!syncInfo || syncInfo.state==="已同步") && !window.demo;
  const connected=()=>board.dataset.hosted||board.dataset.settings;
  const current=()=>overview()?groups.get(currentGroup)?.row || [...groups.values()][0]?.row:rows.find(r=>r.id===id);
  function metrics(){
    if(cursor!==null)return {active:0,done:0,alerts:[]};
    const key=[id,rev,review.disconnected,syncInfo?.state,Math.floor(Date.now()/30000)].join("/");
    if(key!==revision){
      const map=new Map();
      if(overview())for(const g of groups.values())map.set(g.key,g.row);
      else map.set("",current());
      const grouped=new Map([...map].filter(([,r])=>r).map(([k,row])=>[k,{row,nodes:[],events:[]}]));
      for(const n of nodes)grouped.get(n.cluster||"")?.nodes.push(n);
      for(const e of events.slice(-1500))grouped.get(e.cluster||"")?.events.push(e);
      const present=new Set([...map.values()].map(r=>r?.id));
      for(const row of rows)if(!present.has(row.id)&&(row.signals||row.ops||row.stale))
        grouped.set("extra:"+row.id,{row,nodes:[],events:[]});
      latest=workSummary(grouped.values(),window.demo?Math.max(...rows.map(r=>Date.parse(r.last)||0)):Date.now());
      revision=key;
    }
    return latest;
  }
  function taskPath(row,path){
    if(!path||!row)return "";
    // Overview node paths carry a cluster prefix which is not part of the task.
    if(overview()){
      const cluster=path.split("/")[0];
      if(!cluster || groups.get(cluster)?.row?.id!==row.id)return "";
      path=path.slice(cluster.length);
    }
    return /^\/root(?:\/|$)/.test(path)&&path.length<=512&&!/[\x00-\x1f\x7f]/.test(path)?path:"";
  }
  function signalInfo(){
    const m=metrics(),active=live()&&(overview()||!current()?.stale);
    const issues=overview()?m.alerts:m.alerts.filter(a=>a.id===id);
    const nextScope=active?id:"";
    if(!active || nextScope!==noticeScope){previousIssues=null;noticeTarget=null;}
    if(active && previousIssues?.summary!==m){
      const keys=new Set(), added=[];
      const byID=new Map(rows.map(row=>[row.id,row]));
      for(const issue of issues){
        const node=issue.node?.startsWith("/root")&&issue.node.length<=512?issue.node:taskPath(byID.get(issue.id),issue.path);
        const key=JSON.stringify([issue.id,node,issue.title]);
        keys.add(key);
        if(previousIssues&&!previousIssues.keys.has(key))added.push({taskID:issue.id,node});
      }
      // A batch with several destinations must not be attributed to the first one.
      noticeTarget=added.length===1?added[0]:null;
      previousIssues={keys,summary:m};
    }
    noticeScope=nextScope;
    return {taskID:overview()?"":id,live:active,following:!!window.flowIsFollowing?.(),
      noticeRoutes:true,noticeTarget,activeCount:m.active,completedCount:m.done,attentionCount:issues.length,
      state:!active?"paused":issues.length?"attention":m.active?"active":"idle"};
  }
  function unavailable(){
    open("attention");
    status.textContent="通知对应的任务或节点已不可用，请查看当前待处理事项。";
    return false;
  }
  async function notice(key,node=""){
    if(typeof key!=="string"||typeof node!=="string"||!key||node.length>512)return unavailable();
    // A resumed WebKit page may still show the pre-notification snapshot.
    // Refresh the authenticated view before matching a node or leaving replay.
    const prior=id, stamp=++navigation;
    if(board.dataset.hosted){
      if(cursor!==null)seek(null);
      // A timer may already be fetching the live snapshot. Do not treat a
      // skipped poll as confirmation that a newly reported node is missing.
      for(let n=0;busy && n<40;n++){
        await new Promise(resolve=>setTimeout(resolve,50));
        if(signal.aborted||navigation!==stamp||id!==prior)return false;
      }
      if(busy)return unavailable();
      await poll();
      if(signal.aborted||navigation!==stamp||id!==prior)return false;
    }
    if(!rows.some(r=>r.id===key&&!r.stale)||review.disconnected)return unavailable();
    return focus(key,node,-1,true);
  }
  function resume(){
    if(!route||!rev)return;
    const r=route;route=null;
    if(!rows.some(x=>x.id===r.id&&(!r.notice||!x.stale))){
      if(r.notice)unavailable();
      return;
    }
    if(id!==r.id){
      if(r.requested)return;
      route={...r,requested:true};choose(r.id);return;
    }
    if(r.position>=0){
      const i=events.findIndex(e=>Date.parse(e.time)===r.position && (!r.node||e.src===r.node||e.dst===r.node));
      if(i>=0)seek(i);
      else {if(cursor!==null)seek(null);open("continuity");status.textContent="记录已超出保留范围，已定位到实时任务。";return;}
    } else if(cursor!==null)seek(null);
    if(r.node){
      if(nodes.filter(n=>n.path===r.node).length===1)locate(r.node);
      else if(r.notice)unavailable();
      else {open("continuity");status.textContent="接力节点已不可用，已打开任务。";}
    }
  }
  function focus(key,node="",position=-1,notice=false){
    if(typeof key!=="string"||!key)return false;
    sheet.close();if($("recap").open)$("recap").close();
    route={id:key,node,position,notice};resume();return true;
  }
  const go=r=>()=>focus(r.id);
  function renderAttention(){
    const m=metrics(), issues=m.alerts, low=budgets.low();
    const warnings=partialPast()?[]:ledger.warnings(mergeHistory(rows,past));
    const count=issues.length+low.length+warnings.length;
    if(ledger.configured()){
      renderPast();
      if(partialPast())note("历史尚未读完，暂不判断月度预算。");
    }
    heading(count ? "需要留意 · "+count:"当前没有待处理事项");
    if(!count)note("画布上的分支暂无异常。任务结束不代表已通过验收。");
    for(const x of low)line(x.provider+" · 额度偏低",x.label||x.device,usageAmount(x),null,"warn");
    for(const draw of warnings)draw();
    for(const a of issues.slice(0,64)){
      line(a.title,a.task+" · "+a.reason,"定位 ›",()=>{
        sheet.close();
        if(a.path&&agents.has(a.path))locate(a.path);else focus(a.id,a.node);
      },a.rank<2?"warn":"");
    }
    if(issues.length>64)note("优先显示前 64 条，切入单个对话查看详细信息。");
    heading("正在协作");
    for(const r of rows.filter(r=>r.active&&!r.stale).slice(0,12))
      line(r.title,[source(r),r.deviceLabel||r.project].filter(Boolean).join(" · "),r.count+" 个节点 ›",go(r));
    note("失败、中断和待确认覆盖已收到的任务。未上报或已截掉的节点无法判断。");
  }
  function select(label,items,value,change){
    const s=make("select");s.setAttribute("aria-label",label);
    for(const [v,title] of items)s.add(new Option(title,v));
    s.value=value;s.onchange=()=>{change(s.value);render();};return s;
  }
  function renderInsights(){
    renderPast();
    if(partialPast())note("仅统计已加载的任务。读完历史后可查看月度账本、预算和分工建议。");
    const options=make("div","opOptions");
    const available=mergeHistory(rows,past);
    const projects=[...new Set(available.map(r=>r.project).filter(Boolean))];
    if(!projects.includes(project))project="";
    options.append(select("时间范围",[[1,"24 小时"],[7,"7 天"],[30,"30 天"]],period,v=>period=Number(v)),
      select("任务类型",[["","全部职责"],...Object.entries(workKinds)],category,v=>category=v),
      select("计价单位",[["USD","美元"],["CNY","人民币"]],currency,v=>currency=v),
      select("项目",[["","所有项目"],...projects.map(v=>[v,v])],project,v=>project=v));
    content.append(options);
    const now=window.demo?Math.max(...rows.map(r=>Date.parse(r.last)||0)):Date.now();
    const m=workInsights(available,category,period*86400000,now,currency,project);
    const cost=n=>usageAmount({unit:currency,value:n});
    heading((partialPast()?"已加载样本消费 · ":"任务消费 · ")+(m.costs?cost(m.cost):"暂无金额记录"));
    if(m.costs){
      const chart=make("div","opChart"), max=Math.max(...m.buckets.values(),.01);
      for(const start of m.starts){
        const n=m.buckets.get(start),bar=make("span");
        bar.title=new Date(start).toLocaleString()+" 起 · "+(n==null?"无记录":cost(n));
        bar.style.height=(n==null?2:Math.max(5,100*n/max))+"%";chart.append(bar);
      }
      content.append(chart);
      for(const [name,total] of [...m.units].sort((a,b)=>b[1]-a[1]).slice(0,8))
        line(name||"未标注项目","按任务最后活动日归集",cost(total));
    }
    if(!partialPast())ledger.draw(available,now,currency,project,category);
    heading("工具表现");
    for(const g of m.entries){
      const rate=g.decided?Math.round(g.accepted/g.decided*100)+"% 通过":"未验收";
      const sub=[g.all+" 个任务",g.decided+" 次验收",g.timed?"平均 "+span(g.duration/g.timed):"",g.priced?"均价 "+cost(g.cost/g.priced):""];
      line(source({runtime:g.tool})||g.tool,sub.filter(Boolean).join(" · "),rate);
    }
    if(!m.entries.length)note(partialPast()?"已加载的样本中没有匹配的任务。":"这段时间没有匹配的任务。");
    if(partialPast())return;
    heading("分工建议");
    if(category && m.ranked.length>=2){
      const [a,b]=m.ranked;
      const label=a.accepted/a.decided>b.accepted/b.decided?"优先考虑":"验收率相同，可比较";
      line(workKinds[category]+" · "+label+" "+a.tool,
        a.accepted+"/"+a.decided+" 通过 · "+b.tool+" "+b.accepted+"/"+b.decided+" 通过");
    }else note("选择职责后，至少两种工具各有 3 次明确验收，才会比较历史通过率。");
    const overlap=overlapTime(nodes);
    note("当前画布已结束分支的重叠时长 "+span(overlap)+"。重叠不等于节省的工时。仅统计已加载样本，余额不计入任务成本。");
  }
  function renderDelivery(){
    const items=rows.filter(r=>r.ops), selected=current();
    const index=items.findIndex(r=>r.id===selected?.id);
    if(index>0)items.unshift(...items.splice(index,1));
    heading("交付记录 · "+items.length);
    if(!items.length)note("尚未关联工程证据。可在开发机运行 ./relaycomb evidence --list 选择任务。工程数据默认不共享。");
    for(const r of items.slice(0,48)){
      const o=r.ops,g=o.github||{},a=o.automation;
      const time=a?.at??o.captured;
      line(r.title,[o.commit||source(r),g.pr?"PR #"+g.pr:"",a?(a.binding==="active"?"目录匹配":"指定任务"):"",
        time?fmtTime(time*1000):"",r.stale?"上报已中断":""].filter(Boolean).join(" · "),
        o.outcome==="accepted"?"验收通过 ›":o.outcome==="rejected"?"验收未过 ›":"查看 ›",go(r));
      const chips=make("div","opChips");
      const chip=(k,v)=>{if(v!=null&&v!=="")chips.append(make("span","",k+" "+v));};
      for(const [k,v] of [["工作树",o.dirty===true?"有改动":o.dirty===false?"干净":""],["上游",o.pushed===true?"包含提交":o.pushed===false?"未包含":""],
        [a?"手动测试":"测试",o.total!=null?o.passed+"/"+o.total:""],["版本",g.release?"已发布":g.release===false?"未发布":""],
        ["清理",o.cleaned===true?"已确认":o.cleaned===false?"待完成":""],["成本",o.cost!=null?usageAmount({value:o.cost,unit:o.currency}):""],
        ["重叠改动",o.conflicts?o.conflicts+" 个文件":""]])chip(k,v);
      if(o.agents){
        for(const [index,value] of Object.entries(o.agents))
          chip("Agent "+index+" ·",usageAmount({value,unit:o.currency}));
      }
      const stages=(label,checks)=>{
        for(const [key,title] of [["ci","CI"],["tests","测试"],["build","构建"],["deployment","部署"]])
          chip(label+title,stage[checks[key]]);
        if(checks.total!=null)chip(label+"测试数",checks.passed+"/"+checks.total);
        if(checks.artifacts!==undefined)chip(label+"产物",checks.artifacts===null?"暂无记录":(checks.partial?"≥ ":"")+checks.artifacts+" 个");
      };
      stages(a?"GitHub ":"",{...g,...a?.actions});
      if(a?.report==="matched")stages("报告 ",a.checks);
      content.append(chips);
      if(a){
        const {issue,conflicts,missing,failed}=deliveryChecks(o);
        const warnings=[issue,a.unmerged>0?a.unmerged+" 个文件存在合并冲突":"",
          conflicts.length?"记录不一致 · "+conflicts.join("、"):"",failed.length?"检查失败 · "+failed.join("、"):""];
        if(warnings.some(Boolean))line("请复核",warnings.filter(Boolean).join("。"),"!",null,"warn");
        if(missing.length)note("缺少证据 · "+missing.join("、"));
      }
    }
    if(items.length>48)note("仅列出前 48 项。打开任务后可优先查看它的交付记录。");
    note("在可信目录运行 ./relaycomb evidence --auto --repo . 可匹配唯一活跃任务。加 --report 文件读取 CI 报告，或加 --github 查询远端。");
    note("目录匹配只记录采样时的 HEAD。上游状态来自本地跟踪分支。产物数量不代表通过验证，验收与清理需明确记录。");
  }
  function renderDevices(){
    const devices=new Map();
    for(const r of rows){
      const key=r.device||"local";
      if(!devices.has(key))devices.set(key,{r,count:0});
      const entry=devices.get(key);entry.count++;
      if(r.ops?.resources && (!entry.ops||r.ops.captured>entry.ops.captured))entry.ops=r.ops;
    }
    heading("上报来源 · "+devices.size);
    for(const [key,{r,count,ops}] of devices){
      const label=r.deviceLabel|| (window.demo?"演示设备":"本机");
      const seen=r.seen?" · "+fmtTime(r.seen*1000):"";
      line(label,count+" 个任务"+seen,r.stale?"待同步":r.origin==="server"?"已上报":"本地",null,r.stale?"warn":"");
      const a=key==="local"?shared?.resources||ops?.resources:ops?.resources;
      if(a){
        line("可用磁盘 "+bytes(a.diskFreeBytes),"总容量 "+bytes(a.diskTotalBytes)+" · 构建缓存 "+bytes(a.cacheBytes));
        line((a.cpuCount??"—")+" 核 · 1 分钟负载 "+(a.load1?.toFixed(2)??"—"),"可用内存 "+bytes(a.availableMemoryBytes)+" / "+bytes(a.memoryBytes));
        if(ops?.captured)note("采样于 "+fmtTime(ops.captured*1000));
      }
    }
    const ctx=[...events].reverse().find(e=>Number.isFinite(e.context)&&e.limit>0);
    if(ctx)line("最近一次上下文采样",ctx.context+" / "+ctx.limit,Math.round(ctx.context/ctx.limit*100)+"%");
    note("只展示已有任务的上报设备。设备资源为采样值。服务器模式不会读取查看机的本地任务和资源。");
  }
  async function fetchState(payload){
    if(!connected()||window.demo||signal.aborted||loading)return;
    const token=++generation;
    loading=true;
    if(sheet.open&&tab==="continuity")for(const b of content.querySelectorAll("button"))b.disabled=true;
    const controller=request=new AbortController(), timer=setTimeout(()=>controller.abort(),8000);
    try{
      const response=await fetch(payload?"continuity":"operations",{method:payload?"POST":"GET",
        headers:{"X-RelayComb":"operations","Content-Type":"application/json"},body:payload?JSON.stringify(payload):undefined,
        cache:"no-store",redirect:"error",signal:controller.signal});
      if(!response.ok)throw Error(String(response.status));
      const data=await response.json();
      if(token!==generation||signal.aborted)return;
      shared=data;
      if(data.shared && Array.isArray(data.items)){
        if(syncStars)review.importMarks(data.items);
        if(payload)status.textContent="接力状态已同步";
      }
    }catch(err){
      if(token!==generation)return;
      shared=null;
      status.textContent=err.message==="404"?"服务端未开启接力":err.message==="409"?"任务记录已更新，请重新定位后交接":"暂时无法同步，稍后重试";
    }finally{
      clearTimeout(timer);
      if(token===generation){loading=false;request=null;if(sheet.open)render();}
    }
  }
  function renderContinuity(){
    if(!shared?.shared){
      heading(loading?"正在读取服务器…":"接力未启用");
      note("需要 4.0 服务端启用 --allow-continuity 并连接到同一服务器。原有本机标记不受影响。");
      return;
    }
    note("主动交接的任务、标记时间与关注状态对本服务器所有已授权查看者可见。");
    const r=current();
    if(r?.origin==="server"&&!r.stale){
      const saved=shared.items.find(v=>v.id===r.id);
      const path=taskPath(r,cursor!==null?events[cursor]?.src:focusId);
      const label=overview()?(path?"交接选中节点":"交接选中任务"):"交接当前进度";
      if(board.dataset.hosted)note("要在 Mac 上继续，请先点下方交接按钮，再在连接同一服务器的 Mac 上打开「跨设备接力 → 继续」。");
      line(r.title,source(r),label,()=>fetchState({id:r.id,node:path,position:overview()?-1:cursor??-1,...(!overview()&&cursor!==null?{at:events[cursor]?.time}:{})}));
      content.append(button(saved?.watch?"取消共享关注":"共享关注",()=>fetchState({id:r.id,watch:!saved?.watch})));
    }
    content.append(button(syncStars?"停止合并到本机":"合并共享标记到本机",()=>{
      syncStars=!syncStars;
      if(syncStars)review.importMarks(shared.items);
      render();
    }));
    heading("其他设备也能继续");
    const mapping=new Map(rows.map(r=>[r.id,r]));
    for(const item of shared.items){
      const row=mapping.get(item.id);if(!row)continue;
      const el=line((item.watch?"★ ":"")+row.title,fmtTime(item.stamp)+(item.position>=0?" · 回放位置":" · 实时"),"继续 ›",
                    ()=>focus(item.id,item.node,item.position));
      const forget=button("移除共享标记",()=>fetchState({id:item.id,forget:true}),"opForget");
      el.after(forget);
    }
    if(!shared.items.length)note("还没有共享的任务。");
  }
  let past=null, reading=null, sourceHint="", days=7, historyProject="", historyKind="", historicalUnit="USD";
  const pageSize=50, maxHistory=4096, seenCursors=new Set();
  let retryPast=false, pageStart=0, batchRead=null;
  const partialPast=()=>!!(reading||retryPast||past?.nextCursor);
  function clearPast(){
    batchRead=null;
    reading?.abort();reading=null;past=null;sourceHint="";
    seenCursors.clear();retryPast=false;pageStart=0;
  }
  async function completePast(){
    if(reading||batchRead||!past?.nextCursor)return;
    const token=batchRead={};
    render();
    while(batchRead===token&&past?.nextCursor&&sheet.open&&connected()&&!signal.aborted&&
          syncInfo?.state==="已同步"&&cursor===null){
      await loadPast(true,token);
      if(batchRead!==token||retryPast||!past?.nextCursor)break;
      // Yield between pages and stay below the relay's shared read limit.
      await new Promise(resolve=>setTimeout(resolve,40));
    }
    if(batchRead===token){
      batchRead=null;
      if(sheet.open)render();
    }
  }
  function stopBatch(){
    batchRead=null;
    reading?.abort();reading=null;
    sourceHint="已停止读取，保留已加载的指标。";
    status.textContent=sourceHint;render();
  }
  async function loadPast(manual=false,batch=null){
    if(window.demo){
      past=window.demoHistory;
      sourceHint="模拟任务 · 按最后活动时间比较相邻周期";
      return;
    }
    if(reading||batchRead!==batch||!syncInfo||!connected()||signal.aborted||!sheet.open||(!manual&&past))return;
    const after=past?.nextCursor;
    const ctrl=reading=new AbortController(), timeout=setTimeout(()=>ctrl.abort(),8000);
    const options={headers:{"X-RelayComb":"operations"},cache:"no-store",redirect:"error",signal:ctrl.signal};
    retryPast=false;sourceHint="正在读取保留的指标…";
    if(manual&&!batch){status.textContent=sourceHint;render();}
    try{
      let response=await fetch("history?limit="+pageSize+(after?"&cursor="+after:""),options);
      // Older relays match only the exact route. Never retry an auth failure or
      // splice an unpaged legacy response into a partially loaded result.
      if(!after&&response.status===404&&reading===ctrl)response=await fetch("history",options);
      if(!response.ok)throw Error(String(response.status));
      const result=await response.json();
      if(reading!==ctrl||signal.aborted)return;
      const next=result.nextCursor, paged=next!==undefined;
      // Never combine pages from different retention policies or an older server.
      if(after&&(!paged||past.days!==result.days))throw Error("409");
      if(!Array.isArray(result.samples)||result.samples.length>(paged?pageSize:maxHistory)||
          !Number.isInteger(result.days)||result.days<1||result.days>90||
          (paged&&next!==null&&(typeof next!=="string"||!/^[A-Za-z0-9_-]{32}$/.test(next)||
            seenCursors.has(next)||seenCursors.size>=Math.ceil(maxHistory/pageSize))))throw Error();
      const samples=new Map((past?.samples||[]).map(item=>[item.key,item]));
      for(const item of result.samples){
        if(typeof item?.key!=="string"||!/^[a-f0-9]{32}$/.test(item.key)||
            typeof item.project!=="string"||!/^[a-f0-9]{32}$/.test(item.project)||
            typeof item.runtime!=="string"||!Number.isFinite(item.last)||Math.abs(item.last)>8.64e15)throw Error();
        if(!samples.has(item.key))samples.set(item.key,item);
      }
      if(samples.size>maxHistory)throw Error();
      if(next)seenCursors.add(next);
      if(!batch)pageStart=after&&samples.size?Math.floor((samples.size-1)/pageSize)*pageSize:0;
      past={days:result.days,samples:[...samples.values()],nextCursor:next};
      sourceHint="保留 "+past.days+" 天 · 每台上报机最多 512 项 · "+
        (next?"还有更早的记录":"已读完可用记录");
    }catch(e){
      if(reading!==ctrl)return;
      if(["400","401","403","404","409"].includes(e.message)){
        past=null;seenCursors.clear();pageStart=0;
      }
      retryPast=e.message!=="404";
      sourceHint=!retryPast?"服务器未开启历史保留，当前仅比较已加载任务。":
        past?"读取失败，已保留上次加载的记录。":"历史暂不可用，请稍后重试。";
    }finally{
      clearTimeout(timeout);
      if(reading===ctrl){
        reading=null;
        if(batch&&past?.nextCursor&&!retryPast){
          status.textContent="正在读取历史 · 已加载 "+past.samples.length+" 项";
          return;
        }
        if(sheet.open&&(tab==="history"||tab==="insights"||tab==="attention"&&ledger.configured())&&
           !content.querySelector(".opBudget input:focus")){
          if(manual)status.textContent=retryPast||!past?sourceHint:"已加载 "+past.samples.length+" 项历史记录";
          render();
        }
      }
    }
  }
  function historyStatus(){
    return (past&&!window.demo?"已加载 "+past.samples.length+" 项 · ":"")+sourceHint;
  }
  function renderPast(){
    if(!sourceHint)return;
    const box=make("div","opHistory");
    box.tabIndex=-1;box.dataset.paging="status";
    box.setAttribute("aria-busy",String(!!(reading||batchRead)));
    box.append(make("span","opNote",historyStatus()));
    if(batchRead){
      const stop=button("停止读取",stopBatch);
      stop.dataset.paging="all";box.append(stop);
    }else if(partialPast()){
      const more=button(reading?"读取中…":retryPast?"重试":"加载更多",()=>loadPast(true));
      more.dataset.paging="more";
      more.setAttribute("aria-disabled",String(!!reading));
      box.append(more);
      if(past?.nextCursor&&!reading&&!retryPast){
        const all=button("加载全部指标",completePast);
        all.dataset.paging="all";box.append(all);
      }
    }
    content.append(box);
  }
  function renderSamples(){
    if(!past?.samples.length||window.demo)return;
    const end=Math.min(pageStart+pageSize,past.samples.length);
    const nav=make("div","opHistory");
    nav.tabIndex=-1;nav.dataset.paging="range";
    nav.append(make("h3","","历史记录 · "+(pageStart+1)+"–"+end));
    for(const [step,label] of [[-1,"上一页"],[1,"下一页"]]){
      const start=pageStart+step*pageSize;
      if(start<0||start>=past.samples.length)continue;
      const move=button(label,()=>{pageStart=start;render();});
      move.dataset.paging=String(step);
      nav.append(move);
    }
    content.append(nav);
    const byId=new Map(rows.map(row=>[row.id,row]));
    for(const item of past.samples.slice(pageStart,end)){
      const flags=[item.failed?"失败或中断":"",item.waiting?"等待确认":"",item.partial?"节选":""];
      const task=item.live&&byId.get(item.live);
      line(source(item)+" · "+(task?.title||item.key.slice(0,6)),
        [fmtTime(item.last),...flags,task?"打开任务 ›":"仅指标"].filter(Boolean).join(" · "),
        Number.isInteger(item.calls)?item.calls+" 次调用":"",task?()=>focus(task.id):null);
    }
  }
  function renderPath(){
    const group=overview()?groups.get(currentGroup):null;
    const r=current();
    if(!r)return;
    const trail=group?events.filter(e=>e.cluster===group.key):events;
    const stats=handoffAnalysis(trail);
    const name=path=>aliases.get(path)||"未命名节点";
    const jump=entry=>()=>focus(r.id,taskPath(r,entry.src),Date.parse(entry.time));
    heading("关键路径 · "+r.title);
    if(group?.partial||r.truncated)note("当前为节选，可能缺少交接。打开完整任务可查看更多。");
    if(stats.critical.length){
      const first=stats.critical[0];
      const route=make("div","opPath");
      route.append(make("b","",name(first.a)));
      for(const step of stats.critical.slice(0,12)){
        const marker=button(name(step.b)+" · "+span(step.ms),jump(trail[step.i]),"opHop");
        route.append(make("span","","→"),marker);
      }
      content.append(route);
      note("以已闭合的最长交接为起点，沿明确嵌套关系展开。内层耗时包含在外层，不重复相加。");
    }else note("还没有能唯一配对的交接和返回。");
    const chips=make("div","opChips");
    for(const value of [stats.closed+" 次回传","已结束的确认等待 "+span(stats.waiting),
      stats.unresolved?stats.unresolved+" 个节点待确认":"",stats.uncertain?stats.uncertain+" 段无法判定":"",
      stats.repeated?stats.repeated+" 次重复交接":""]){
      if(value)chips.append(make("span","",value));
    }
    content.append(chips);
    if(stats.first){
      const {e}=stats.first;
      line("最早异常 · "+name(e.src),[e.kind,stats.caller?"来自 "+name(stats.caller):"",fmtTime(Date.parse(e.time))].filter(Boolean).join(" · "),
        "回放 ›",jump(e),"warn");
      note("先核对该事件和上游交接。事件先后本身无法证明因果。");
    }else if(r.signals?.["失败"]||r.signals?.["中断"]){
      line("部分异常在事件窗口外","打开任务查看对应节点","定位 ›",()=>focus(r.id,(r.signals["失败"]||r.signals["中断"])[0]),"warn");
    }
    if(group)content.append(button("打开完整任务",go(r)));
  }
  function renderHistory(){
    renderPast();
    if(partialPast()){
      note("读完历史后可比较相邻周期，查看分工建议。");
      renderPath();renderSamples();return;
    }
    const data=mergeHistory(rows,past);
    const now=window.demo?Math.max(...rows.map(r=>Date.parse(r.last)||0)):Date.now();
    const projects=[...new Set(data.map(r=>r.project).filter(Boolean))];
    if(!projects.includes(historyProject))historyProject="";
    const filters=make("div","opOptions");
    filters.append(select("对比周期",[[1,"近 24 小时"],[7,"近 7 天"],[30,"近 30 天"]],days,v=>days=Number(v)),
      select("复盘项目",[["","所有项目"],...projects.map(x=>[x,x])],historyProject,v=>historyProject=v),
      select("复盘职责",[["","所有职责"],...Object.entries(workKinds)],historyKind,v=>historyKind=v),
      select("复盘币种",[["USD","美元"],["CNY","人民币"]],historicalUnit,v=>historicalUnit=v));
    content.append(filters);
    const {recent,prior,ranked}=compareWindows(data,now,days,historicalUnit,historyProject,historyKind);
    const cash=value=>usageAmount({unit:historicalUnit,value});
    const rate=g=>g.decided?Math.round(100*g.accepted/g.decided)+"%":"—";
    const table=make("div","opCompare");
    table.setAttribute("aria-label","相邻等长时间段对比");
    const summary=(label,read)=>{
      table.append(make("span","",label),make("span","",read(prior)),make("b","",read(recent)));
    };
    table.append(make("span","","指标"),make("span","","上期"),make("b","","本期"));
    summary("任务",g=>g.total);
    summary("失败或中断",g=>g.total?g.failed:"—");
    summary("验收通过率",rate);
    summary("耗时中位数",g=>g.median===null?"—":span(g.median));
    summary("已记录费用",g=>g.priced?cash(g.cost):"—");
    content.append(table);
    if(!sourceHint)note("按已加载任务的最后活动时间比较相邻周期。未写入本机历史。");
    if(past&&past.days<2*days)note("保留期限短于两个对比周期，上期数据可能不足。");
    note("本期有 "+recent.decided+" 项已验收、"+recent.priced+" 项有同币种费用、"+recent.partial+" 项为节选或不完整。");
    if(historyKind&&ranked.length>=2){
      heading("分工建议 · "+workKinds[historyKind]);
      const [a,b]=ranked;
      note(a.rate===b.rate?"验收率并列，结合费用和耗时选择。":"按两期已验收样本，可优先考虑 "+harnessName(a.name)+"。");
      for(const t of ranked.slice(0,5)){
        line(harnessName(t.name)+" · "+t.accepted+"/"+t.decided+" 通过",
          [t.price===null?"费用样本不足":"中位费用 "+cash(t.price),t.duration===null?"时长样本不足":"中位耗时 "+span(t.duration)].join(" · "),rate(t));
      }
    }else note("选定职责后，每种工具至少需要 3 次明确验收，满足条件的工具达到两种时提供建议。");
    renderPath();
    renderSamples();
  }
  function render(){
    if(!sheet.open)return;
    const scroll=content.scrollTop;
    const active=scope.activeElement;
    const paging=active?.dataset?.paging;
    const filter=active?.tagName==="SELECT"&&content.contains(active)&&active.getAttribute("aria-label");
    content.replaceChildren();
    for(const b of $("opTabs").children)b.setAttribute("aria-pressed",String(b.dataset.tab===tab));
    if(cursor!==null&&tab!=="continuity"){
      note("回放中，返回实时后查看最新状态。");content.append(button("返回实时",()=>{seek(null);render();}));
    }else if((review.disconnected||syncInfo&&syncInfo.state!=="已同步")&&!window.demo){
      note("当前连接不可用。恢复同步后自动更新。");
    }else ({attention:renderAttention,insights:renderInsights,history:renderHistory,devices:renderDevices,delivery:renderDelivery,continuity:renderContinuity})[tab]();
    if(loading&&tab==="continuity")for(const b of content.querySelectorAll("button"))b.disabled=true;
    content.scrollTop=scroll;
    if(paging){
      const targets=[...content.querySelectorAll("[data-paging]")];
      const fallback=paging==="more"||paging==="all"?"status":"range";
      const target=targets.find(n=>n.dataset.paging===paging)||targets.find(n=>n.dataset.paging===fallback);
      target?.focus({preventScroll:true});
    }else if(filter){
      const target=[...content.querySelectorAll("select")].find(n=>n.getAttribute("aria-label")===filter);
      target?.focus({preventScroll:true});
    }
  }
  function open(next){
    if(review.station)return false;
    if(batchRead&&tab!==next)stopBatch();
    if(!sheet.open){tips.close();$("chooser").hidden=true;sheet.showModal();}
    tab=Object.hasOwn(tabs,next)?next:"attention";
    content.scrollTop=0;
    status.textContent="";
    if(tab==="devices"||tab==="continuity")fetchState();
    if(tab==="history"||tab==="insights"||(tab==="attention"&&ledger.configured()))loadPast();
    render();return true;
  }
  function reset(){
    clearPast();
    generation++;request?.abort();request=null;loading=false;shared=null;route=null;revision="";latest=null;
    navigation++;previousIssues=null;noticeTarget=null;noticeScope="";
    syncStars=false;sheet.close();content.replaceChildren();status.textContent="";
  }
  for(const [k,v] of Object.entries(tabs)){
    const b=button(v,()=>open(k),"opTab");b.dataset.tab=k;$("opTabs").append(b);
  }
  $("opOpen").onclick=()=>open("attention");
  $("opClose").onclick=()=>sheet.close();
  on(sheet,"close",()=>{if(!sheet.open){clearPast();content.replaceChildren();}});
  on(window,"keydown",e=>{
    if(e.shiftKey && e.key.toLowerCase()==="o" && !e.metaKey&&!e.altKey && e.target===scope.body)open("attention");
  });
  const refresh=()=>{
    if(route)resume();
    const attention=cursor===null && !review.disconnected && metrics().alerts.length>0;
    if(attention!==marked){marked=attention;$("opOpen").classList.toggle("marked",attention);}
    if(sheet.open&&!content.contains(scope.activeElement))render();
  };
  interval(()=>{
    if(scope.hidden)return;
    if((sheet.open&&tab==="continuity")||syncStars)fetchState();
    if(sheet.open)refresh();
  },15000);
  window.flowOperationsOpen=open;
  window.flowFocusTask=id=>focus(id);
  window.flowFocusNotice=notice;
  signal.addEventListener("abort",()=>{reset();delete window.flowOperationsOpen;delete window.flowFocusTask;delete window.flowFocusNotice;},{once:true});
  return {refresh,reset,signalInfo};
}
