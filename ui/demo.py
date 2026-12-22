from pathlib import Path
from datetime import datetime,timedelta
import json
start=datetime(2026, 12, 21, 17, 16, 44)
def at(n):return (start+timedelta(seconds=n)).isoformat()
paths=['/root','/root/search_ui','/root/query_api','/root/test_suite']
events=[]
def add(t,i,k,msg,j=None):
 e=dict(time=at(t),src=paths[i],dst='' if j==None else paths[j],kind=k,text=msg)
 events.append(e)
for i in range(4):
 add(i*12,i,'启动','开始执行')
 if i:add(i*12,0,'派工',['','添加搜索栏和键盘导航。','接入查询接口，处理空结果。','添加搜索回归用例。'][i],i)
for t in range(4,180,2):
 i=(t//2+t//7)%4
 if i*12>t or (i==3 and t>135) or (i==2 and t>155) or t%19<3:continue
 add(t,i,'工具',[['list_agents','send_message','wait_agent'],['Read · Search.tsx','Edit · Input.tsx','Test · Focus'],['Read · Query.py','Test · API','Edit · Cache.py'],['Read · Cases.json','Test · Search','Edit · Cases.json']][i][t%3])
for t,i,j,msg in [
 (51,1,0,'搜索栏支持键盘导航了，正在接入接口。'),
 (71,0,3,'请覆盖空查询和网络重试。'),
 (96,3,1,'已补充空结果样例，可以验证提示文案。'),
 (109,2,0,'查询接口已接通，正在验证缓存。'),
 (130,0,1,'请在窄窗口下检查结果列表。'),
 (138,3,0,'搜索回归测试通过，覆盖了空结果和超时重试。'),
 (157,2,0,'接口联调完成，重复查询会使用缓存。'),
 (177,1,0,'窄屏布局已调整，键盘焦点保持在选中行。'),
 (185,0,1,'请再确认一下清空搜索后焦点的位置。')]:
 add(t,i,'回传' if t in [138,157] else '消息',msg,j)
for t,i in [(139,3),(158,2)]:add(t,i,'完成','已完成')
paths.extend(['/root/search_ui/keyboard','/root/search_ui/layout','/root/query_api/cache','/root/test_suite/fixtures'])
for i,parent in enumerate([1,1,2,3],4):
 add(i*10,parent,'派工',['验证焦点切换','检查窄屏布局','检查缓存命中','准备测试样例'][i-4],i)
 add(i*10+1,i,'启动','开始执行')
 add(i*10+4,i,'工具',['Test · Tab','Read · Grid.css','Test · Query','Edit · Fixture'][i-4])
add(112,7,'消息','样例已就绪，可以检查键盘导航。',4)
add(117,4,'回传','键盘导航正常。',1)
add(126,5,'回传','窄屏布局检查完毕。',1)
add(135,7,'回传','测试数据已更新。',3)
add(146,6,'回传','缓存命中验证通过。',2)
for i,t in enumerate([118,127,147,136],4):add(t,i,'完成','已完成')
events.sort(key=lambda e:e['time'])
for i,e in enumerate(events):e.update(context=[64000,37000,52000,27000,12000,15000,26000,14000][paths.index(e['src'])]+i*130,limit=128000)
nodes=[dict(path=p,nick='',state='完成' if i>1 else '运行中',start=at((12 if i<4 else 10)*i),last=at(185),model='Codex',tools=0) for i,p in enumerate(paths)]
for i,(n,role) in enumerate(zip(nodes,['主控','前端开发','接口开发','测试','键盘导航','布局检查','缓存检查','测试数据'])):
 n['nick']='主控协调' if i==0 else role
 n['role']='主控' if i==0 else '子 Agent'
rows=[dict(project='Example / Search',id='demo',cwd='demo',title='全局搜索 · 接口联调与交互验证',start=at(0),count=len(paths),origin='local',deviceLabel='本机',runtime='codex'),
      dict(project='Example / Audio',id='demo-b',cwd='audio',title='音频预览 · 波形与播放验证',start=at(2),count=4,origin='server',device='studio',deviceLabel='Mac Studio',runtime='claude')]
other=['/root','/root/waveform','/root/decoder','/root/audio_test']
names=dict(zip(paths,other))
nb=[dict(n,path=path,nick='主控协调' if i==0 else role,model='Claude Code',state='失败' if i==3 else n['state'])
    for i,(n,path,role) in enumerate(zip(nodes,other,['主控','界面开发','音频解码','测试']))]
eb=[]
for i,e in enumerate(events):
 if e['src'] not in names or e['dst'] and e['dst'] not in names:continue
 src=names[e['src']]; dst=names.get(e['dst'],'')
 kind='失败' if src==other[3] and e['kind']=='完成' else e['kind']
 if e['kind']=='回传' and src==other[3]:continue
 msg={'派工':'检查音频预览链路。','消息':'请确认波形与播放时间一致。','工具':['Read · Wave','Test · Audio','Edit · Track'][i%3],'回传':'已验证解码输出。'}.get(kind,kind)
 eb.append(dict(e,src=src,dst=dst,text=msg,kind=kind))
data={'demo':dict(nodes=nodes,events=events),'demo-b':dict(nodes=nb,events=eb)}
base=Path(__file__).resolve().parent.parent
import sys
from types import SimpleNamespace
sys.path.insert(0,str(base/'src'))
from monitor import dashboard,index_issues
tools = len(sys.argv)==3 and sys.argv[1]=='--tools'
porcelain = len(sys.argv)==3 and sys.argv[1]=='--porcelain'
hive = porcelain or (len(sys.argv)==3 and sys.argv[1]=='--hive')
if hive:
    # A wide, entirely synthetic exchange for checking the fixed-size canvas.
    names = ['主控协调','产品设计','前端开发','交互设计','接口开发','测试验证','文档整理',
             '搜索排序','索引构建','数据同步','无障碍','键盘导航','布局检查',
             '兼容验证','内容校对','性能分析','异常处理','样式设计','缓存优化']
    paths = ['/root'] + [f'/root/worker{i}' for i in range(1, len(names))]
    events = []
    add(0,0,'启动','核对搜索页面的交互与数据。')
    for i in range(1,len(names)):
        add(i,0,'派工','负责'+names[i]+'，请回传验证结果。',i)
        add(i,i,'启动','开始执行')
    add(20,1,'消息','搜索栏保留清空按钮，键盘焦点要可见。',2)
    add(22,2,'消息','已收到，空结果页面同步调整。',1)
    add(26,3,'消息','检查键盘操作和列表焦点顺序。',11)
    add(29,11,'回传','按下 Esc 后，焦点回到搜索栏。',3)
    add(32,17,'消息','深色模式的选中态已提高对比度。',1)
    add(38,8,'回传','索引构建完成，可开始核对搜索排序。',0)
    add(43,4,'消息','分页接口已就绪，空结果也包含总数。',2)
    add(47,2,'回传','已接入分页，键盘与空结果检查通过。',0)
    add(50,5,'回传','回归通过，已覆盖桌面和触屏。',0)
    add(53,0,'消息','请汇总本轮结果和使用说明。',6)
    nodes = [dict(path=p,nick=names[i],role='子 Agent' if i else '主控',
                  state='完成' if i in (2,5,8,11) else '运行中',
                  start=at(i),last=at(53),model='Codex',tools=0) for i,p in enumerate(paths)]
    rows = [dict(rows[0], title='全局搜索 · 多 Agent 联调', last=at(53), count=len(nodes))]
    data = {'demo':dict(nodes=nodes,events=events)}
if porcelain:
    # The same two pending requests must remain discoverable while the
    # other branches return. These are synthetic events, never live data.
    for i in (3,17):
        add(54,i,'等待确认','等待确认')
    for i in (7,12,14):
        add(55,i,'回传',names[i]+'检查通过。',0)
        add(55,i,'完成','已完成')
        nodes[i]['state']='完成'
    for i,n in enumerate(nodes):
        n['last']=at(55)
        n['runtime'] = ('codex','claude','antigravity','antigravity','claude','codex','codex')[i%7]
        n['model'] = ''
    rows[0].update(last=at(55))
    names=['主控协调','索引构建','需求分析','交互设计','前端开发','文档整理','测试验证']
    paths=paths[:7]
    events=[]
    add(0,0,'启动','准备全局搜索。')
    for i in range(1,len(names)):
        add(i,0,'派工','请完成'+names[i]+'。',i)
        add(i,i,'启动','开始执行')
    add(7,3,'消息','首次打开搜索时，要显示最近访问吗？',0)
    add(7,3,'等待确认','等待确认')
    for i,text in [(2,'项目、任务和消息均已纳入搜索。'),(6,'空状态和焦点切换通过验证。'),
                   (4,'已接入全局搜索，支持用方向键选择结果。')]:
        add(len(events),i,'回传',text,0)
        add(len(events),i,'完成','已完成')
    data['search']=dict(nodes=[dict(nodes[i],nick=name,state='完成' if i in (2,4,6) else '运行中',
                                    last=events[-1]['time']) for i,name in enumerate(names)],events=events)
    rows.insert(0,dict(rows[0],id='search',title='全局搜索',count=7,last=events[-1]['time']))
if tools:
    # A separate reproducible scenario for cross-runtime delegation.
    rows=[dict(project='Example / Search',id='demo',cwd='demo',title='全局搜索 · 跨工具协作',
               start=at(0),last=at(176),count=5,origin='local',deviceLabel='本机',runtime='codex')]
    paths=['/root','/root/claude','/root/claude/antigravity','/root/claude/codex','/root/dsh']
    events=[]
    add(0,0,'启动','整理搜索需求')
    add(5,0,'工具','Claude Code')
    add(6,0,'调用','Claude Code',1)
    # Simulated fixed-word summaries in the redacted format; the call/return events stay separate.
    add(10,1,'任务','摘要 · 修复 · 界面、交互')
    add(10,1,'启动','检查实现')
    add(17,1,'工具','Antigravity')
    add(18,1,'调用','Antigravity',2)
    add(29,0,'工具','DSH')
    add(30,0,'调用','DSH',4)
    add(47,2,'返回','Antigravity',1)
    add(56,1,'工具','Codex')
    add(57,1,'调用','Codex',3)
    add(94,3,'返回','Codex',1)
    add(110,1,'进展','摘要 · 核验 · 交互')
    add(128,1,'消息','摘要 · 更新 · 界面',0)
    add(128,1,'返回','Claude Code',0)
    add(176,0,'进展','等待 DSH 的结果')
    specs=[('主控协调','主控',0,176,'运行中'),('Claude Code','cli-linked:claude',6,128,'已返回'),
           ('Antigravity','cli:antigravity',18,47,'已返回'),('Codex','cli:codex',57,94,'已返回'),
           ('DSH','cli:dsh',30,30,'已请求')]
    nodes=[dict(path=p,nick=n,role=r,state=st,start=at(a),last=at(b),model='',tools=0)
           for p,(n,r,a,b,st) in zip(paths,specs)]
    for node,reason in zip(nodes[1:],('explicit','no-id','missing','waiting')):
        node['trace']=reason
    data={'demo':dict(nodes=nodes,events=events)}
for i,row in enumerate(rows):
    index_issues(row,data[row['id']])
    row.setdefault('last',at(185))
    row['active']=True
    row['ops']=dict(category='test' if i else 'build',currency='USD',cost=0.42 if i else 1.28,
                    passed=47 if i else 48,total=48,commit='b30de1a52ab0' if i else '1df38f09aee0',
                    pushed=True,dirty=False,conflicts=i,github=dict(pr=24+i,ci='failure' if i else 'success',
                    deployment='pending',release=False))
if tools:
    rows[0]['ops'].update(agents={'1':0.2,'2':0.5,'3':0.18,'4':0.4},
                          providers={'1':'codex','2':'claude','3':'antigravity','4':'codex'})
mock=SimpleNamespace(rev=1,rows=rows,detail=lambda uid:data[uid])
data["@all:"]=json.loads(dashboard(mock,"@all:"))
payload=json.dumps(dict(rows=rows,data=data),ensure_ascii=False)
boot="""window.demo=true;const fixture="""+payload+""";window.demoRead=async key=>({ok:true,json:async()=>({rows:fixture.rows,rev:1,...fixture.data[key.startsWith('@all:')?'@all:':key||'demo']})});startLocal()"""
if porcelain:
    boot=boot.replace('startLocal()', 'primary=mountBoard("search");document.getElementById("dock").hidden=true;primary.start()')
elif hive:
    boot=boot.replace('startLocal()', 'primary=mountBoard("demo");primary.start()')
if tools:
    sample=[dict(provider=p,unit=u,remaining=n,label=l,source='模拟')
            for p,u,n,l in [('codex','%',67,'5 小时'),('claude','%',18,'7 天'),
                            ('dsh','CNY',42.65,'余额'),('antigravity','%',54,'每周')]]
    boot=boot.replace('startLocal()', 'window.demoUsage='+json.dumps(sample)+
        '.map(v=>({...v,asOf:Date.now()/1000}));primary=mountBoard("demo");primary.start()')
examples=[dict(key=f'{i:032x}',project='e'*32,live=None,runtime='codex' if i%2 else 'claude',
               age=i,seconds=44+i*13,active=False,failed=i in (3,9,10),waiting=False,
               ops=dict(category='build',currency='USD',cost=round(.24+.09*i,2),
                        outcome='rejected' if i in (3,10) else 'accepted')) for i in range(1,14)]
boot=boot.replace('window.demo=true;', 'window.demo=true;window.demoHistory={days:30,samples:'+
    json.dumps(examples)+'.map(x=>({...x,last:Date.parse("'+at(0)+'")-x.age*86400000,'+
    'start:Date.parse("'+at(0)+'")-x.age*86400000-x.seconds*1000}))};')
s=(base/'src/index.html').read_text().replace('/*BOOT*/ startLocal()',boot)
(Path(sys.argv[2]) if tools or hive else base/'Demo.html').write_text(s)
