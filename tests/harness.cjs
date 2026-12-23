// Isolated cross-runtime playback and budget UI using the generated harness demo.
const { chromium }=require("playwright");
const { readFileSync }=require("node:fs");
const { resolve,join }=require("node:path");
const assert=require("node:assert/strict");
const fixture=readFileSync(resolve(process.argv[3]),"utf8");
const probe=`
  window.demoBoard={
    get nodes(){return [...agents.values()].map(n=>[n.path,n.status,n.cli])},
    get focus(){return focusId},
    open(path){tips.show(path)},
    step(n){seek(n)},
    mark(k){return appImages[k]},
    get marksReady(){return ["codex","claude","antigravity"].every(k=>{const i=this.mark(k);return i instanceof HTMLImageElement&&i.complete&&i.naturalWidth>0})},
    get tipMark(){
      const i=document.querySelector("#tipIcon img");
      return i&&i.complete&&i.naturalWidth>0&&["codex","claude","antigravity"].find(k=>this.mark(k).src===i.src)||null;
    },
    // Resolve each cached bitmap back to the SVG painted on it, then check
    // the bitmap's actual position on the visible canvas in CSS pixels.
    drawn(){
      const icons=new Map(), proto=CanvasRenderingContext2D.prototype;
      const marks=[],real=proto.drawImage,k=cv.width/width;
      iconCache.clear();
      proto.drawImage=function(img,...a){
        const brand=["codex","claude","antigravity"].find(n=>demoBoard.mark(n)===img);
        if(brand) icons.set(this.canvas,brand);
        const key=icons.get(img);
        if(this===ctx&&key){
          const [x,y,w,h]=a.length>=8?a.slice(4):a.length>=4?a:[a[0],a[1],img.width,img.height];
          const t=ctx.getTransform(),cx=x+w/2,cy=y+h/2;
          marks.push([key,(t.a*cx+t.c*cy+t.e)/k,(t.b*cx+t.d*cy+t.f)/k]);
        }
        return real.apply(this,arguments);
      };
      try{paint(motion)}finally{proto.drawImage=real}
      return {marks,cells:[...agents.values()].map(n=>[n.path,n.px+ox,n.py+oy,cellRadius(n,false)])};
    },
  };
`;
(async()=>{
 const browser=await chromium.launch({executablePath:process.argv[2]});
 try{
  const errors=[];
  for (const [width,height] of [[1280,820],[390,844]]) {
    const p=await browser.newPage({viewport:{width,height},deviceScaleFactor:2,hasTouch:width<600});
    p.setDefaultTimeout(5000);
    p.on("pageerror",e=>errors.push(e.message));
    await p.setContent(fixture.replace("/*CHECK*/",probe));
    await p.waitForFunction(()=>window.demoBoard?.nodes.length===5);
    assert.equal(await p.locator("#runtime option").count(),21);
    await p.waitForTimeout(640);
    if(width===1280){
      // The canvas itself draws each runtime's mark inside that node's cell once the images are loaded.
      await p.waitForFunction(()=>demoBoard.marksReady);
      const {marks,cells}=await p.evaluate(()=>demoBoard.drawn());
      // Half the closest centre-to-centre distance: a mark inside it belongs to exactly one cell.
      for(const [path,mark] of [["/root","codex"],["/root/claude","claude"],["/root/claude/antigravity","antigravity"],["/root/claude/codex","codex"]]){
        const cell=cells.find(c=>c[0]===path);
        assert.ok(cell,path+" 不在画布节点中");
        const hits=marks.filter(m=>Math.hypot(m[1]-cell[1],m[2]-cell[2])<cell[3]*.85).map(m=>m[0]);
        assert.deepEqual([...new Set(hits)],[mark],path+" 画布图标应为 "+mark);
      }
    }
    const snap=async name=>{
      if(process.env.RELAYCOMB_TEST_OUTPUT)await p.screenshot({path:join(process.env.RELAYCOMB_TEST_OUTPUT,name+width+".png"),scale:"css"});
    };
    // Text of a tooltip line that is actually on screen at this viewport.
    const seen=async id=>{
      const box=await p.locator(id).boundingBox();
      assert.ok(box&&box.x>=0&&box.y>=0&&box.x+box.width<=width&&box.y+box.height<=height,id+" 不在视口内");
      return p.locator(id).innerText();
    };
    assert.ok(await p.evaluate(()=>document.querySelector("#usageNotice").getBoundingClientRect().top>=document.querySelector("#signals").getBoundingClientRect().bottom));
    await snap("graph");
    await p.click("#usageNotice");
    assert.match(await p.innerText("#usagePanel"),/18%/);
    assert.match(await p.innerText("#usagePanel"),/DSH/);
    await p.waitForTimeout(300);
    await snap("usage");
    await p.click("#usageClose");
    await p.evaluate(()=>demoBoard.open("/root/claude"));
    await p.waitForSelector("#tipCaller");
    await p.waitForSelector("#tipIcon img");
    await p.waitForFunction(()=>demoBoard.tipMark==="claude");
    assert.match(await p.locator("#tipMeta").textContent(),/已关联/);
    await p.waitForTimeout(270);
    await snap("link");
    // Redacted summaries: the assignment, the latest progress and where the reply went.
    assert.equal(await seen("#tipAssignment"),"分工 · 修复 · 界面、交互");
    assert.equal(await seen("#tipProgress"),"进展 · 核验 · 交互");
    assert.match(await seen("#tipMessage"),/消息 · 发给 主控协调\s+摘要 · 更新 · 界面$/);
    await p.click("#tipCaller");
    assert.equal(await p.evaluate(()=>demoBoard.focus),"/root");
    await p.click("#barMore");
    await p.click("#callsOpen");
    assert.equal(await p.locator(".callRow").count(),4);
    assert.match(await p.innerText("#callsSummary"),/4 次调用.*已收到返回.*1 未见返回.*1 已关联/);
    assert.match(await p.innerText("#callsList"),/Claude Code → Antigravity/);
    assert.match(await p.innerText("#callsList"),/未见明确的子会话 ID/);
    assert.match(await p.innerText("#callsList"),/未关联子会话/);
    assert.ok(await p.locator("#callInspector").evaluate(el=>el.scrollWidth<=el.clientWidth));
    await snap("calls");
    await p.selectOption("#callsFilter","pending");
    assert.equal(await p.locator(".callRow").count(),1);
    await p.click(".callRow");
    assert.equal(await p.evaluate(()=>demoBoard.focus),"/root/dsh");
    await p.evaluate(()=>window.flowOperationsOpen("history"));
    await p.waitForSelector(".opHop");
    assert.equal(await p.locator(".opHop").count(),2);
    assert.match(await p.innerText(".opPath"),/Claude Code/);
    await p.selectOption('[aria-label="复盘职责"]',"build");
    assert.match(await p.innerText("#opContent"),/分工建议/);
    await p.locator(".opHop").first().click();
    await p.waitForFunction(()=>document.querySelector("#tick").value==="2");
    await p.click("#live");
    const seek=n=>p.evaluate(i=>{demoBoard.step(i);return demoBoard.nodes},n);
    assert.equal((await seek(0)).length,1);
    assert.equal((await seek(2)).find(n=>n[2]==="claude")[1],"已请求");
    await p.click("#barMore");
    await p.click("#callsOpen");
    assert.equal(await p.locator(".callRow").count(),1);
    assert.doesNotMatch(await p.innerText("#callsList"),/已关联子会话|已收到返回|已返回|Antigravity|启动参数/);
    await p.click("#callsClose");
    // Early replay shows the assignment only; later progress and replies must not leak.
    await seek(3);
    await p.evaluate(()=>demoBoard.open("/root/claude"));
    assert.equal(await seen("#tipAssignment"),"分工 · 修复 · 界面、交互");
    assert.doesNotMatch((await p.locator("#tipProgress,#tipMessage,#tipEvent").allTextContents()).join(),
      /进展|回传|返回|核验|更新/);
    await p.evaluate(()=>demoBoard.open(""));
    // Indices after the summaries: Antigravity returns at 9, Claude Code at 15.
    assert.equal((await seek(6)).find(n=>n[2]==="antigravity")[1],"已请求");
    assert.equal((await seek(9)).find(n=>n[2]==="antigravity")[1],"已返回");
    assert.equal((await seek(15)).find(n=>n[2]==="claude")[1],"已返回");
    await p.click("#live");
    await p.click(await p.locator("#swarm").isVisible()?"#swarm":"#navBack");
    await p.waitForFunction(()=>demoBoard.nodes.filter(n=>n[2]).length===4);
    await p.close();
  }
  assert.deepEqual(errors,[]);
  console.log("Cross-runtime graph, caller tooltip, replay, overview and budget alert passed on desktop and phone");
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
