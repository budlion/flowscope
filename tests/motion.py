"""Run with python3 tests/motion.py /path/to/chrome after rebuilding Demo.html."""
from pathlib import Path
import subprocess
import sys
import tempfile

CHECK = r"""
setTimeout(async()=>{
try{
const check=(v,msg)=>{if(!v)throw Error(msg)}
const pixels=()=>{paint(motion);return cv.toDataURL()}
const liveFixture=localRead
const sample=events.find(e=>e.dst)
window.demo=false
check(cv.width>=innerWidth*2,"high resolution backing")
// A narrow window collapses the inspector until the user opens it.
if ($("dock").hidden) $("toggle").click()
check(!$("dock").hidden,"open inspector")
stepGlide(performance.now()+330) // Finish camera travel before comparing frozen pixels.
panel="全部";feed()
const preserved=$("feed").firstElementChild
preserved.open=true
packets=[];motion=1000;paint(motion)
// Exercise the actual transmission painter in isolation. Local state
// changes only tint a fixed bevel. Concurrent events share a single stroke.
const traceSample = (ms, count, event = sample) => {
  packets = Array.from({length:count}, () => ({e:event, start:0}))
  let strokes=[], disks=0
  const arc=ctx.arc, stroke=ctx.stroke
  ctx.arc=function(...args){ disks++; return arc.apply(this,args) }
  ctx.stroke=function(...args){strokes.push([this.globalAlpha,this.lineWidth]); return stroke.apply(this,args)}
  let accents
  try {
    const activity=activityAt(ms)
    accents=activity.accents
    for (const [a,links] of activity.links)
      for (const [b,signal] of links) flowStroke(route(a,b),signal,false)
  } finally {ctx.arc=arc;ctx.stroke=stroke}
  check(!disks && strokes.every(([,w]) => w<=3), "line-only transmission")
  return {strokes, accents}
}
const middle = traceSample(265,1).strokes
check(middle.length===1 && middle[0][0]<1,"one soft link")
check(traceSample(265,96).strokes.length===1,"burst coalesced")
check(traceSample(70,1).strokes[0][0]<middle[0][0],"fade in")
check(traceSample(466,1).strokes[0][0]<middle[0][0],"fade out")
check(traceSample(466,1).accents.has(graph.representative.get(sample.dst)),"recipient tint")
const localSignal=traceSample(270,1,{src:sample.src,kind:"工具"})
check(!localSignal.strokes.length && localSignal.accents.size===1,"stationary local activity")
check(traceSample(561,1).accents.size===0 && packets.length===0,"retired activity")
const old=events
localRead=async()=>({ok:true,json:async()=>({rows,nodes,events:[...old,sample],rev:2})})
await poll()
check(packets.length===1,"arrival")
check(preserved.isConnected&&preserved.open,"preserve expanded content")
let frame1=pixels();motion+=260
check(pixels()!==frame1,"live movement")
$('live').click()
let frozen=pixels()
localRead=async()=>({ok:true,json:async()=>({rows,nodes,events:[...old,sample,sample],rev:3})})
await poll()
frame(2000);frame(2100)
check(frozen===pixels()&&events.length===old.length+1,'freeze')
$('live').click()
check(events.length===old.length+2&&packets.length===1,'restore')
$('play').click()
let first=pixels();motion+=320
check(first!==pixels(),'replay')
$('play').click()
let paused=pixels();frame(3000);frame(3100);check(paused===pixels(),'pause')
seek(null);window.demo=true;toggle(true);centerOn("")
folded.add('/root/search_ui');update();check(agents.size===6,'collapse')
locate('/root/search_ui/layout');check(agents.size===8,'locate')
focusId='';centerOn("");update()
motion+=500;layoutTime+=500;stepGlide(performance.now()+500);packets=[];let frames=[]
$('finish').click()
check(!rack && pixels().length>1000,'night mode')
const bar=$("bars").firstChild
for(let i=0;i<60;i++){
 $("tick").value=i
 $("tick").dispatchEvent(new Event("input"))
}
check(pendingSeek===59,"coalesced input")
frame(4100)
check($("dock").hidden&&!$("feed").childElementCount,"skip hidden history during scrub")
toggle(false)
check(cursor===59&&$("feed").firstElementChild.event===events[59],"scrub position")
toggle(true);stepGlide(performance.now()+330)
check(bar===$("bars").firstChild,"preserve histogram")
$("tick").value=1
$("tick").dispatchEvent(new Event("input"))
$("tick").dispatchEvent(new Event("change"))
check(cursor===1&&endIndex===2,"last change")
// The fake frame queue lets us check both sides of the idle/wake boundary.
layoutTime+=500
frame(4200)
check(frameHandle===null,"paused canvas sleeps")
const playGlyph=$("play").firstChild
$("tick").value=2
$("tick").dispatchEvent(new Event("input"))
check(frameHandle!==null,"range wakes sleeping canvas")
frame(4217)
check(cursor===2 && frameHandle===null,"seek settles in one frame")
check(playGlyph===$("play").firstChild,"preserve play glyph")
speed=8
$("play").click()
const startTime=lastStep
frame(startTime+100);check(cursor===2,"replay clock before first step")
frame(startTime+125);check(cursor===3,"replay clock advances")
frame(startTime+226);check(cursor===4,"replay keeps fractional time")
$("play").click();speed=1
seek(1)
reveal(cv)
const firstReveal=reveals.get(cv)
reveal(cv)
check(firstReveal&&reveals.get(cv)===firstReveal,"coalesce rapid transitions")
// Fixed world units across replay, large sessions, panel toggles, and DPR.
const fixedScale=()=>{
 paint(motion)
 const matrix=ctx.getTransform()
 check(Math.abs(matrix.a*width/cv.width-1)<.0001&&Math.abs(matrix.d*height/cv.height-1)<.0001,"unexpected canvas scaling")
}
const fixed=()=>{
 fixedScale()
 const cells=hits.filter(h=>h.hex)
 check(cells.length && cells.every(h=>h.path==="/root" ? h.w===142&&h.h===164 : h.w===104&&h.h===120),"fixed size by role")
}
fixed()
check(!$("zoom")&&!$("plus")&&!$("minus"),"no zoom controls")
const wheel=opts=>cv.dispatchEvent(new WheelEvent("wheel",{...opts,cancelable:true,bubbles:true}))
const beforePan=[ox,oy]
wheel({deltaX:45,deltaY:-60})
check(ox===beforePan[0]-45&&oy===beforePan[1]+60,"trackpad")
wheel({shiftKey:true,deltaY:2,deltaMode:1})
check(ox===beforePan[0]-77&&oy===beforePan[1]+60,"horizontal scroll")
wheel({deltaY:100,ctrlKey:true})
check(ox===beforePan[0]-77&&oy===beforePan[1]+60,"pinch ignored")
const releaseOrigin=[ox,oy]
drag=[0,0,dx,dy,7];dragged=false
cv.onpointermove({clientX:4,clientY:-17,pointerId:7})
cv.onpointerup({clientX:17,clientY:-23,pointerId:7})
check(ox===releaseOrigin[0]+17 && oy===releaseOrigin[1]-23 && !drag,"final drag sample")
drag=[0,0,dx,dy,7]
cv.onlostpointercapture({pointerId:7})
check(!drag,"lost pointer capture")
fixed()
toggle(false);fixed();toggle(true);fixed()
seek(0);$("center").click();stepGlide(performance.now()+500);fixed()
check(ox===width/2&&oy===height/2,"center")
seek(null);fixed()
// Detailed status labels crossfade on the single-task canvas.
const changing=agents.get("/root");
const saved=changing.status;
const labelKey=changing.path+"|20"
check(textFrames.get(labelKey)?.value.startsWith(saved),"state text")
changing.status="失败"
paint(motion)
check(textFrames.get(labelKey)?.previous.startsWith(saved),"outgoing text")
check(textFrames.get(changing.path+"|badge")?.previous===saved,"outgoing state glyph")
let draws=[]
const fill=ctx.fillText.bind(ctx)
ctx.fillText=(s,x,y)=>{if(String(s).startsWith("失败"))draws.push([ctx.globalAlpha,y]);fill(s,x,y)}
motion+=135;paint(motion)
check(draws.some(([alpha,y])=>alpha>0&&alpha<1&&y>20),"incoming text fade")
motion+=150;paint(motion);ctx.fillText=fill
check(textFrames.get(labelKey)?.previous===null,"text settled")
changing.status=saved
const f=hits.find(h=>h.fold&&h.path==="/root/search_ui")
const press={clientX:ox+f.x,clientY:oy+f.y,pointerId:1}
drag=[press.clientX,press.clientY,dx,dy,1]
cv.onpointerup(press);fixed()
const moved=hits.find(h=>h.fold&&h.path===f.path)
check(folded.has(f.path)&&Math.abs(ox+moved.x-press.clientX)<1&&Math.abs(oy+moved.y-press.clientY)<1,"stable fold")
folded.clear()
nodes=[nodes[0],...Array.from({length:100},(_,i)=>({...nodes[0],path:"/root/worker"+i}))]
update();locate("/root/worker99");motion+=500;layoutTime+=500;stepGlide(performance.now()+500);fixed()
check(hit({clientX:width/2,clientY:height/2}).path==="/root/worker99","locate at 100%")
const drawn = hits.filter(h=>h.hex)
const inView = [...agents.values()].filter(a=>Math.abs(ox+a.px-width/2)<=width/2+125 &&
  oy+a.py>=-125-canvasTop && oy+a.py<=height+125)
check(drawn.length===inView.length && drawn.length<agents.size &&
  inView.every(a=>drawn.some(h=>h.path===a.path)),"only nearby cells painted")
$("center").click();stepGlide(performance.now()+500);fixed()
check(hit({clientX:width/2,clientY:height/2}).path==="/root","return to root")
const lastFrame = new Map([...agents].map(([path,a])=>[path,[ox+a.px,oy+a.py]]))
nodes.push({...nodes[0],path:"/root/new"})
update();layoutTime+=500;fixed()
check([...lastFrame].every(([p,[x,y]])=>Math.hypot(agents.get(p).px+ox-x,agents.get(p).py+oy-y)<0.01),
  "a new outer cell does not move existing siblings")
// The running glyph uses replay time. Other shapes must remain static.
const glyph=(status,time,compact)=>{
 ctx.save();ctx.setTransform(1,0,0,1,50,80);ctx.clearRect(-40,-80,80,80);
 drawStatus(status,time,compact);ctx.restore()
 return ctx.getImageData(20,0,60,80).data.join(",")
}
for(const compact of [false,true]){
 const shapes=new Set()
 for(const state of ["运行中","完成","失败","中断","静默","待同步"]){
   const a=glyph(state,0,compact),b=glyph(state,450,compact)
   check((a!==b)===(state==="运行中"),"state motion: "+state)
   shapes.add(a)
 }
 check(shapes.size===6,"distinct status icons")
}
const taskCell=hits.find(h=>h.hex)
// The overview uses a single surface and a timeline shared by isolated task paths.
localRead=liveFixture;window.demo=true;$("swarm").click()
await new Promise(r=>setTimeout(r,30));paint(motion)
check(overview()&&groups.size===2&&agents.size===12&&document.querySelectorAll("canvas").length===1,"single overview")
check(edges.every(edge=>edge.a.cluster===edge.b.cluster),"no cross-task edges")
check($("now").textContent.includes("模拟动态"),"live activity")
const parts=[...groups.values()]
check(parts.every(g=>g.visible&&g.root&&g.latest),"per-task activity")
fixedScale()
const compact=hits.filter(h=>h.hex)
check(compact.length>0&&compact.every(h=>h.w>0&&h.h>0&&h.w<taskCell.w&&h.h<taskCell.h),"compact overview cells")
const assigned=compact.map(h=>agents.get(h.path)).find(a=>a.assignment)
check(compact.some(h=>h.h===100)&&compact.some(h=>h.h===76)&&compact.every(h=>h.h===(agents.get(h.path).depth?76:100)),"fixed overview hierarchy")
check(assigned && textFrames.get(assigned.path+"|20")?.value,"compact state line")
tips.show(assigned.path)
check($("tipAssignment").textContent.includes(assigned.assignment),"node assignment in popover")
tips.close()
const activeRoot=parts[0].root.path
tips.show(activeRoot)
check(!$("tipFold").hidden,"fold control visible")
$("tipFold").click();paint(motion)
check($("agentTip").hidden && folded.has(activeRoot),"popover collapse")
tips.show(activeRoot)
check($("tipFold").textContent==="展开","popover expand action")
$("tipFold").click()
check(!folded.has(activeRoot),"popover expand")
layoutTime+=350;paint(motion)
tips.show(activeRoot);$("tipLocate").click()
stepGlide(performance.now()+300)
check(focusId===activeRoot && $("agentTip").hidden,"popover locate")
homeView();stepGlide(performance.now()+300);paint(motion)
tips.show(activeRoot)
const origin=[ox,oy]
wheel({deltaX:28,deltaY:-18})
check($("agentTip").hidden && ox===origin[0]-28&&oy===origin[1]+18,"overview pan")
wheel({deltaY:-100,ctrlKey:true})
wheel({deltaY:100,metaKey:true})
fixedScale()
check(ox===origin[0]-28&&oy===origin[1]+18,"overview pinch ignored")
const sizes=new Map(compact.map(h=>[h.path,h]))
const remaining=hits.filter(h=>h.hex&&sizes.has(h.path))
check(remaining.length>0&&remaining.every(h=>h.w===sizes.get(h.path).w&&h.h===sizes.get(h.path).h),"fixed overview cell size")
selectGroup(parts[1].key)
check(!!glideState,"camera movement")
stepGlide(performance.now()+330)
check(currentGroup===parts[1].key,"group navigation")
homeView();stepGlide(performance.now()+330);paint(motion)
seek(0);paint(motion)
check(groups.size===2&&[...groups.values()].filter(g=>g.latest).length<2,"no future events")
seek(null);$("single").click();await new Promise(r=>setTimeout(r,30))
check(!overview()&&nodes.length>0,"open selected task")
document.title='PASS'
}catch(e){document.title='FAIL '+e.message}
},600)
"""
if __name__ == '__main__':
    demo = (Path(__file__).resolve().parents[1] / 'Demo.html').read_text()
    # Drive the animation clock deterministically, retaining the actual canvas renderer.
    html = demo.replace('frameHandle = requestAnimationFrame(frame);', 'frameHandle = 1;').replace('/*CHECK*/', ';'+CHECK)
    with tempfile.TemporaryDirectory() as folder:
        page = Path(folder).resolve() / 'test.html'
        page.write_text(html)
        result = subprocess.check_output([
            sys.argv[1], '--headless', '--window-size=1024,960',
            '--user-data-dir='+folder, '--no-first-run', '--disable-gpu',
            '--disable-background-networking', '--virtual-time-budget=1400',
            '--dump-dom', page.as_uri()+"#task"], timeout=45)
        if b'<title>PASS</title>' not in result:
            raise SystemExit(result.split(b'<title>')[-1].split(b'</title>')[0][:150])
        print('Tapered strokes, burst coalescing, canvas motion, freeze, resume, replay, focus, fixed-size pan, 101 nodes, compact overview, text fade and night theme passed')
