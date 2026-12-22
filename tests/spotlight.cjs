// Run with Node for graph logic. Pass a Chromium executable for interaction tests.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const read = key => fs.readFileSync(path.join(__dirname,"..",key),"utf8");
const {projectGraph,indexEvents,spotlightRoutes,trackScale} = new Function(
  read("ui/graph.js")+"\n"+read("ui/spotlight.js")+
  ";return {projectGraph,indexEvents,spotlightRoutes,trackScale}"
)();
const root="/root", agent=root+"/a", tool=agent+"/b", peer=root+"/c";
const tasks=[root,agent,tool,peer].map(path=>({path,role:path===tool?"cli:claude":""}));
const event=(t,kind,src,dst="")=>({time:new Date(t*1000).toISOString(),kind,src,dst});
const trail=[
  event(0,"启动",root),event(2,"派工",root,agent),event(3,"派工",root,peer),
  event(4,"调用",agent,tool),event(5,"消息",peer,agent),event(6,"完成",agent),
  event(7,"调用失败",tool,agent),event(12,"回传",agent,root),event(15,"派工",root,agent)
];
const history = indexEvents(trail,indexEvents(trail.slice(0,4)));
function query(target,mode,end=trail.length,folded=[]) {
  const {visible}=projectGraph(tasks,trail,false,new Set(folded),history,end);
  return spotlightRoutes(visible,history,end,target,mode);
}
assert.deepEqual(query(agent,"up").matches,[root]);
assert.deepEqual(query(agent,"down").matches,[tool]);
assert.deepEqual([...query(agent,"all").lit].sort(),[root,agent,tool]);
assert.deepEqual(query(root,"failed",6).matches,[]);
assert.deepEqual(query(root,"failed",7).matches,[tool]);
assert.deepEqual(query(root,"failed",7,[agent]).matches,[]);
assert.deepEqual(query(root,"waiting",6).matches,[agent,peer,tool]);
assert.deepEqual(query(root,"waiting",8).matches,[peer]);
assert.deepEqual(query(root,"waiting").matches,[agent,peer]);
assert.deepEqual(query(root,"duration",6).matches,[]);
assert.equal(query(root,"duration",7).duration,3000);
assert.equal(query(root,"duration",8).duration,10000);
assert.deepEqual(query(root,"duration").matches,[tool],"re-dispatch is ambiguous");
assert.deepEqual(query(root,"down",3).matches,[agent,peer],"no future callee");
const approval=[event(0,"等待确认",root),event(1,"工具",root),event(2,"已确认",root)];
const index=indexEvents(approval);
const concurrent=["等待确认","等待确认","已确认","已确认"].map((k,i)=>event(i,k,root));
const pendingIndex=indexEvents(concurrent);
for(const end of [1,2,3,4]){
  const graph=projectGraph([{path:root,state:"运行中"}],concurrent,false,new Set(),pendingIndex,end);
  assert.equal(graph.visible.get(root).status,end===4?"运行中":"等待确认");
}
for (const end of [1,2,3]) {
  const snapshot=projectGraph([{path:root,state:"运行中"}],approval,false,new Set(),index,end);
  const pending=spotlightRoutes(snapshot.visible,index,end,root,"approval");
  assert.deepEqual(pending.matches,end < 3 ? [root] : []);
}
assert.equal(trackScale(trail).nearest(0.79),7);
assert.equal(trackScale(trail).percent(8),100);
assert.equal(trackScale([trail[2],trail[0]]).timed,false);
assert.equal(trackScale([trail[0],trail[0]]).nearest(1),1);
assert.equal(trackScale([trail[0]]).nearest(0),0);
console.log("Spotlight scope, timed handoffs, ambiguous dispatches and replay boundaries OK");

async function interactions(chrome) {
  const browser = await require("playwright").chromium.launch({executablePath:chrome,headless:true});
  try {
    const errors=[];
    const demo = read("Demo.html").replace("/*CHECK*/",`
      window.inspectCanvas = {
        geometry:() => JSON.stringify([...agents.values()].map(a=>[a.path,a.x,a.y,ox,oy])),
        selected:() => spotlight.target,
        spotlight:() => [...agents.keys()].filter(p=>spotlight.includes(p)),
        clock:() => [endIndex,events.length],
        tip:() => tips.show(groups.get(currentGroup).root.path),
        target:() => [anchorPath,currentGroup],
        sample:() => {spotlight.live(events.find(e=>e.cluster!==currentGroup));},
        revoke:() => {localRead=async()=>({ok:true,json:async()=>({
          rev:90,rows:[],nodes:[],events:[],clusters:[],sync:{mode:"server",state:"查看权限失效"}
        })});return poll();},
      };`);
    for (const [width,height] of [[320,568],[390,844],[844,390],[1194,834]]) {
      const p=await browser.newPage({viewport:{width,height},hasTouch:true,isMobile:true,reducedMotion:"reduce"});
      p.on("pageerror",err=>errors.push(err.message));
      p.setDefaultTimeout(4000);
      await p.setContent(demo);
      await p.waitForSelector("#clusterTabs button");
      const inside=async selector=>{
        const box=await p.locator(selector).boundingBox();
        assert.ok(box && box.x>=-1 && box.x+box.width<=width+1 &&
          box.y>=-1 && box.y+box.height<=height+1,selector+" at "+width);
      };
      const tap=selector=>p.locator(selector).tap();
      await inside("#multiTrack");
      await inside("#live");
      await p.locator("#clusterTabs button[title*=全局搜索]").first().tap();
      await p.evaluate(()=>inspectCanvas.tip());
      await inside("#tipSpotlight");
      const old=await p.evaluate(()=>inspectCanvas.geometry());
      await tap("#tipSpotlight");
      assert.equal((await p.evaluate(()=>inspectCanvas.spotlight())).length,8);
      await p.selectOption("#beamMode","duration");
      await inside("#beamClose");
      assert.equal(await p.evaluate(()=>inspectCanvas.geometry()),old);
      assert.match(await p.innerText("#beamNext"),/秒/);
      await tap("#multiTrack");
      await inside("#trackClose");
      assert.equal(await p.locator("#trackNames button").count(),12);
      assert.ok(await p.locator(".trackArrow").count()>0);
      const bar=await p.locator("#trackSurface").boundingBox();
      await p.touchscreen.tap(bar.x+1,bar.y+14);
      assert.equal(await p.locator(".trackArrow").count(),0);
      await p.locator("#trackSurface").press("End");
      await p.waitForFunction(()=>{const [i,n]=inspectCanvas.clock();return i===n;});
      await tap("#trackClose");
      await tap("#live");
      await p.evaluate(()=>{window.flowEnergySaving(true);window.flowFollowLive(true);inspectCanvas.sample()});
      assert.equal(await p.evaluate(()=>window.flowIsFollowing()),true);
      assert.equal(await p.evaluate(()=>{const [a,g]=inspectCanvas.target();return a.startsWith(g+"/");}),true);
      await p.mouse.move(width/2,height/2);
      await p.mouse.wheel(0,30);
      await p.waitForFunction(()=>!window.flowIsFollowing());
      assert.equal(await p.evaluate(()=>window.flowPencilMark()),true);
      assert.equal(await p.evaluate(()=>window.flowPencilMark()),false);
      await tap("#multiTrack");
      await p.evaluate(()=>inspectCanvas.revoke());
      assert.equal(await p.isVisible("#tracks"),false);
      assert.equal(await p.innerText("#trackNames"),"");
      assert.equal(await p.locator("canvas").count(),1);
      await p.close();
    }
    assert.deepEqual(errors,[]);
    console.log("Single fixed canvas, touch spotlight, timeline seek, follow override, Pencil and revocation OK");
  } finally {await browser.close();}
}
if (process.argv[2]) interactions(process.argv[2]).catch(e=>{console.error(e);process.exitCode=1;});
