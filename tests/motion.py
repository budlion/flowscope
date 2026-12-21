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
const sample=events.find(e=>e.dst)
window.demo=false
check(cv.width>=innerWidth*2,"high resolution backing")
panel="全部";feed()
const preserved=$("feed").firstElementChild
preserved.open=true
packets=[];motion=1000;paint(motion)
const old=events
localRead=async()=>({ok:true,json:async()=>({rows,nodes,events:[...old,sample],rev:2})})
await poll()
check(packets.length===1,"arrival")
check(preserved.isConnected&&preserved.open,"preserve expanded content")
let frame1=pixels();motion+=520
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
motion+=500;packets=[];let frames=[]
$('finish').click()
check(!rack && pixels().length>1000,'night mode')
const bar=$("bars").firstChild
for(let i=0;i<60;i++){
 $("tick").value=i
 $("tick").dispatchEvent(new Event("input"))
}
check(pendingSeek===59,"coalesced input")
frame(4100)
check(cursor===59&&$("feed").firstElementChild.event===events[59],"scrub position")
check(bar===$("bars").firstChild,"preserve histogram")
$("tick").value=1
$("tick").dispatchEvent(new Event("input"))
$("tick").dispatchEvent(new Event("change"))
check(cursor===1&&endIndex===2,"last change")
// Fixed world units across replay, large sessions, panel toggles, and DPR.
const fixed=()=>{
 paint(motion)
 const matrix=ctx.getTransform()
 check(Math.abs(matrix.a*width/cv.width-1)<.0001&&Math.abs(matrix.d*height/cv.height-1)<.0001,"unexpected canvas scaling")
 check(hits.some(h=>h.hex&&h.w===177&&h.h===204),"default cell size")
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
fixed()
toggle(false);fixed();toggle(true);fixed()
seek(0);$("center").click();fixed()
check(ox===width/2&&oy===height/2,"center")
seek(null);fixed()
const f=hits.find(h=>h.fold&&h.path==="/root/search_ui")
const press={clientX:ox+f.x,clientY:oy+f.y,pointerId:1}
drag=[press.clientX,press.clientY,dx,dy,1]
cv.onpointerup(press);fixed()
const moved=hits.find(h=>h.fold&&h.path===f.path)
check(folded.has(f.path)&&Math.abs(ox+moved.x-press.clientX)<1&&Math.abs(oy+moved.y-press.clientY)<1,"stable fold")
folded.clear()
nodes=[nodes[0],...Array.from({length:100},(_,i)=>({...nodes[0],path:"/root/worker"+i}))]
update();locate("/root/worker99");motion+=500;fixed()
check(hit({clientX:width/2,clientY:height/2}).path==="/root/worker99","locate at 100%")
check(hits.filter(h=>h.hex).length<10,"offscreen cells culled")
$("center").click();fixed()
check(hit({clientX:width/2,clientY:height/2}).path==="/root","return to root")
document.title='PASS'
}catch(e){document.title='FAIL '+e.message}
},600)
"""
if __name__ == '__main__':
    demo = (Path(__file__).resolve().parents[1] / 'Demo.html').read_text()
    # Drive the animation clock deterministically, retaining the actual canvas renderer.
    html = demo.replace('requestAnimationFrame(frame);', '').replace('</script>', ';'+CHECK+'</script>')
    with tempfile.TemporaryDirectory() as folder:
        page = Path(folder).resolve() / 'test.html'
        page.write_text(html)
        result = subprocess.check_output([
            sys.argv[1], '--headless', '--window-size=1024,960',
            '--user-data-dir='+folder, '--no-first-run', '--disable-gpu',
            '--disable-background-networking', '--virtual-time-budget=1400',
            '--dump-dom', page.as_uri()], timeout=45)
        if b'<title>PASS</title>' not in result:
            raise SystemExit(result.split(b'<title>')[-1].split(b'</title>')[0][:150])
        print('Canvas motion, freeze, resume, replay, focus, fixed-size pan, 101 nodes and night theme passed')
