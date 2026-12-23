"""Generate an offline posture switcher around the synthetic RelayComb viewer."""
from html import escape
from pathlib import Path
import sys

if len(sys.argv) != 2:
    raise SystemExit("Usage: python3 -B ui/fold-preview.py /path/to/preview.html")
demo = (Path(__file__).resolve().parents[1] / "Demo.html").read_text(encoding="utf-8")
if "window.demo=true" not in demo or "window.flowSetFold" not in demo:
    raise SystemExit("Rebuild Demo.html before generating the preview")
page = """<!doctype html>
<html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>RelayComb · 折叠屏交互预览</title>
<style>
*{box-sizing:border-box}body{margin:0;color:#193b37;font:15px/1.55 system-ui,sans-serif;background:#f3f6f5}
header,nav{display:flex;gap:12px;align-items:center;justify-content:center;flex-wrap:wrap}
header{flex-direction:column;padding:20px 10px 12px}strong{font-size:20px;letter-spacing:-.5px}
nav{gap:3px;padding:4px;background:#e6ecea;border-radius:24px}
button{font:inherit;cursor:pointer;border:0;padding:8px 15px;border-radius:24px;background:transparent;color:inherit}
button[aria-pressed=true]{background:white;box-shadow:0 2px 6px #1232;color:#026c57;font-weight:600}
#frame{position:relative;margin:auto}iframe{position:absolute;border:0;transform-origin:top left;
border-radius:24px;box-shadow:0 14px 50px #11332914,0 0 0 1px #1232;background:white}
p{padding:0 14px;margin:2px 0;text-align:center;color:#506860;font-size:13px}
footer{padding:14px 0}
</style>
<header><strong>RelayComb · 折叠屏预览</strong>
<nav aria-label="模拟设备姿态"><button>外屏</button><button>展开</button><button>书本</button><button>桌面半折</button></nav>
<p id="hint" aria-live="polite"></p></header>
<div id="frame"><iframe title="可交互的蜂窝地图" srcdoc="DEMO_SOURCE"></iframe></div>
<footer><p>离线模拟 · 试试拖动画布、定位节点，再切换姿态。所有会话均为模拟数据。</p></footer>
<script>
const frame=document.querySelector("#frame"), screenView=frame.firstElementChild;
const modes=[
 [390,810,null,"单手查看。选中节点后展开，继续跟踪同一任务。"],
 [920,730,null,"内屏整幅地图。拖动时浮层淡出，节点保持原尺寸。"],
 [780,820,{axis:"vertical",x:379,y:0,width:22,height:820},"中间预留竖向折痕。右手回放，左手定位。"],
 [810,706,{axis:"horizontal",x:0,y:348,width:810,height:14},"上方看图，下方查看活动和回放，适合放在桌上使用。"]
];
const controls=[...document.querySelectorAll("button")];
let active=1;
function apply(i){
  active=i;
  controls.forEach((b,j)=>b.setAttribute("aria-pressed",String(i===j)));
  const [w,h,geometry,copy]=modes[i];
  document.querySelector("#hint").textContent=copy;
  const scale=Math.min(1,(innerWidth-24)/w,Math.max(340,innerHeight-frame.offsetTop-62)/h);
  Object.assign(frame.style,{width:w*scale+"px",height:h*scale+"px"});
  Object.assign(screenView.style,{width:w+"px",height:h+"px",transform:"scale("+scale+")"});
  screenView.contentWindow.flowSetFold?.(geometry);
}
controls.forEach((b,i)=>b.onclick=()=>apply(i));
screenView.addEventListener("load",()=>apply(active));
window.addEventListener("resize",()=>apply(active));
apply(active);
</script></html>"""
with Path(sys.argv[1]).open("x", encoding="utf-8") as output:
    output.write(page.replace("DEMO_SOURCE", escape(demo, quote=True)))
