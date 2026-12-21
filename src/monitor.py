"""Local read-only Codex and Claude Code monitor. No third party packages."""
import os, sys, json, time, threading, secrets, re
from datetime import datetime
from pathlib import Path
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

HOME = Path(os.environ.get("CODEX_HOME") or Path.home()/".codex")
def read(raw):
    try:
        # Compact JSONL is UTF-8. Leave BOM, UTF-16/32, indented and text
        # inputs to json.loads' normal encoding detection.
        if isinstance(raw,bytes) and raw.startswith(b'{"'):
            raw=raw.decode('utf-8','surrogatepass')
        return json.loads(raw)
    except (ValueError, UnicodeError): return {}

def body(p):
    return "\n".join(x.get("text","") for x in p.get("content",[]) if isinstance(x,dict)).strip()

_CREDENTIAL = re.compile(r'(?i)(bearer\s+|sk-|ghp_|(?:token|password|api_key)\s*[:=]\s*)[\w./+=-]{6,}')
def clip(s):
    if s.startswith('gAAAAA'):return '正文已加密'
    # Every credential prefix contains punctuation or whitespace. Skip
    # regex replacement for plain tool names without retaining input text.
    if s.isalnum():return s[:1600]
    return _CREDENTIAL.sub(r'\1••••',s)[:1600]

class Log:
    def __init__(self,path):
        self.path=path
        self.pos=0
        self.skip=False
        self.turns={}
        self.current=None
        self.id=''
        self.model=''
    def update(self):
        st=self.path.stat()
        reset=st.st_size<self.pos or getattr(self,'inode',st.st_ino)!=st.st_ino
        if reset:self.__init__(self.path)
        self.inode=st.st_ino
        if self.skip or self.pos==st.st_size: return reset
        old=self.pos
        with self.path.open('rb') as f:
            f.seek(self.pos)
            for line in f:
                if not line.endswith(b'\n'): break
                self.pos+=len(line)
                if self.id:
                    # The cold scan visits every line, including discarded tool output.
                    # Slice each prefix once rather than allocating two generators per line.
                    if len(line)>8000000:continue
                    head=line[:160]
                    if not (b'"response_item"' in head or b'"event_msg"' in head or b'"turn_context"' in head):
                        continue
                    head=line[:185]
                    if (b'"reasoning"' in head or b'"item_completed"' in head or
                        b'"function_call_output"' in head or b'"custom_tool_call_output"' in head):
                        continue
                try: self.accept(read(line))
                except (ValueError,AttributeError,TypeError,KeyError,IndexError): continue
                if self.skip: break
        return reset or old!=self.pos
    def accept(self,d):
        p=d.get('payload',{})
        t=p.get('type',d.get('type'))
        stamp=d.get('timestamp','')
        if t=='session_meta':
            if self.id:return
            source=p.get('source')
            sub=source.get('subagent',{}) if isinstance(source,dict) else {}
            sp=sub.get('thread_spawn',{})
            self.skip=bool(sub and not sp)
            self.parent=sp.get('parent_thread_id') or ''
            self.inferred=bool(self.parent and not sp.get("agent_path"))
            self.pathName=sp.get('agent_path') or ('/root/'+p['id'][:12] if self.parent else '/root')
            self.nick=sp.get('agent_nickname') or ''
            self.role=clip(str(sp.get('agent_role') or sp.get('agent_type') or p.get('agent_role') or ''))[:60]
            self.cwd=p.get('cwd','')
            self.id=p['id']
            return
        if not self.id:return
        if t=='task_started':
            key=p.get('root_turn_id') or p.get('turn_id') or stamp
            self.current=self.turns.setdefault(key,dict(start=stamp,title='',events=[],key=key))
            self.current.update(state='运行中',last=stamp)
        a=self.current
        if not a:return
        kind=''; msg=''; dest=''; src=self.pathName
        if t=='token_count':
            info=p.get('info') or {}
            last=info.get('last_token_usage') or {}
            if a['events'] and last.get('total_tokens'):
                a['events'][-1]['context']=last['total_tokens']
                a['events'][-1]['limit']=info.get('model_context_window') or 0
        if t=='turn_context': a['model']=p.get('model','')
        if t=='message' and p.get('role')=='user' and not a['title']:
            s=body(p).split('# My request for Codex:')[-1].strip()
            if not s.startswith(('<','# AGENTS.md','[Request interrupted')): a['title']=clip(' '.join(s.split()))[:130]
        if t=='agent_message' and p.get('author') and p.get('recipient'):
            s=body(p)
            src=p['author'];dest=p['recipient']
            kind='派工' if 'NEW_TASK' in s[:50] else '回传' if 'FINAL_ANSWER' in s[:50] else '消息'
            msg=s.split('Payload:',1)[-1].strip() or ('正文已加密 · 仅显示通信记录' if any(x.get('type')=='encrypted_content' for x in p.get('content',[])) else '日志无正文')
        elif t in ('custom_tool_call','function_call'):
            kind='工具';msg=p.get('name','')
            if msg in ('exec','exec_command','apply_patch','js'):
                raw=p.get('input') or p.get('arguments') or ''
                match=re.search(r'(?:^|[ /"\n])([A-Za-z0-9_.-]+[.](?:swift|ts|tsx|js|py|json|md|sh|html|css|cpp|rs|kt|m4a|wav))(?=\W|$)',raw)
                if match:msg+='  '+match.group(1)
            if msg in ('spawn_agent','send_message','followup_task','wait_agent','interrupt_agent'):
                args=read(p.get('arguments','{}'))
                msg+='  '+str(args.get('target') or args.get('task_name') or '')
        elif t=='message' and p.get('role')=='assistant' and body(p):
            kind='进展';msg=body(p)
        elif t in ('task_complete','turn_aborted','task_failed'):
            kind=a['state']={'task_complete':'完成','turn_aborted':'中断','task_failed':'失败'}[t]
            msg=kind
        elif t=='task_started':kind='启动';msg='开始执行'
        if kind:
            a['last']=stamp
            a['events'].append(dict(time=stamp,kind=kind,src=src,dst=dest,text=clip(msg)))

CLAUDE_HOME = Path(os.environ.get("CLAUDE_CONFIG_DIR") or Path.home()/".claude")
RUNTIME = os.environ.get("FLOWSCOPE_RUNTIME", "all").lower()


class ClaudeLog:
    """Incremental Claude Code transcript. Keep only data used by the graph."""

    def __init__(self, path):
        self.path = path
        self.child = path.parent.name == 'subagents'
        self.session = path.parent.parent.name if self.child else path.stem
        self.agent = path.stem.removeprefix('agent-') if self.child else ''
        self.pos = 0
        self.inode = None
        self.meta = {}
        self.meta_version = None
        self.turns = []
        self.calls = {}
        self.cwd = self.title = ''

    def update(self):
        stat = self.path.stat()
        reset = self.pos > stat.st_size or self.inode not in (None, stat.st_ino)
        if reset:
            self.__init__(self.path)
        self.inode = stat.st_ino
        changed = reset
        if self.child:
            meta = self.path.with_suffix('.meta.json')
            version = meta.stat().st_mtime_ns if meta.is_file() else None
            if version != self.meta_version:
                val = read(meta.read_bytes()) if version else {}
                self.meta = val if isinstance(val, dict) else {}
                self.meta_version = version
                changed = True
        if self.pos == stat.st_size:
            return changed
        with self.path.open('rb') as f:
            f.seek(self.pos)
            for raw in f:
                if not raw.endswith(b'\n'):
                    break
                self.pos += len(raw)
                if len(raw) > 16_000_000:
                    continue
                try:
                    self.accept(read(raw))
                except (AttributeError, KeyError, TypeError, ValueError):
                    continue
                changed = True
        return changed

    def accept(self, d):
        kind = d.get('type')
        if kind in ('custom-title', 'ai-title'):
            self.title = clip(d.get('customTitle') or d.get('aiTitle') or '')
            return
        if kind not in ('user', 'assistant', 'system') or not d.get('timestamp'):
            return
        stamp = d['timestamp']
        self.cwd = d.get('cwd') or self.cwd
        msg = d.get('message') or {}
        body = msg.get('content', [])
        blocks = [x for x in body if isinstance(x, dict)] if isinstance(body, list) else []
        text = body if isinstance(body, str) else '\n'.join(
            str(x.get('text', '')) for x in blocks if x.get('type') == 'text')
        text = text.strip()
        results = [b for b in blocks if b.get('type') == 'tool_result']
        if kind == 'user' and text.startswith('<task-notification>'):
            match = re.search(r'<tool-use-id>([^<]+)</tool-use-id>', text)
            call = self.calls.get(match[1]) if match else None
            if call:
                status = re.search(r'<status>([^<]+)</status>', text)
                if status and status[1] in ('completed', 'failed', 'killed', 'stopped'):
                    call.update(end=stamp, status='完成' if status[1]=='completed' else '失败')
            return
        if results:
            info = d.get('toolUseResult')
            for b in results:
                call = self.calls.get(b.get('tool_use_id'))
                if not call:
                    continue
                if isinstance(info, dict):
                    call['agent'] = info.get('agentId') or ''
                    if info.get('isAsync') or info.get('status') == 'async_launched':
                        continue
                call.update(end=stamp, status='失败' if b.get('is_error') else '完成')
            return
        if kind == 'user' and not self.child:
            if d.get('isMeta') or d.get('isSidechain') or not text or text.startswith((
                    '<local-command-', '<command-', '<system-reminder>', '<teammate-message',
                    '<bash-', '[Request interrupted')):
                return
            if self.turns and self.turns[-1]['state']=='运行中':
                self.turns[-1]['state']='静默'
            self.turns.append(dict(start=stamp,last=stamp,title=clip(' '.join(text.split()))[:130],
                                   key=str(d.get('uuid') or self.pos),events=[],state='运行中',calls=[]))
        if not self.turns and self.child:
            self.turns.append(dict(start=stamp,last=stamp,events=[],state='运行中',calls=[]))
        if not self.turns:
            return
        turn = self.turns[-1]

        def emit(label, detail):
            turn['last'] = stamp
            turn['events'].append(dict(time=stamp,kind=label,src='/root',dst='',text=clip(detail)))

        if not turn['events']:
            emit('启动', '开始执行')
        if kind == 'assistant':
            turn['model'] = str(msg.get('model') or '')
            for b in blocks:
                if b.get('type') == 'text' and b.get('text'):
                    emit('进展', b['text'])
                if b.get('type') != 'tool_use':
                    continue
                name = str(b.get('name') or 'tool')
                args = b.get('input') or {}
                emit('工具', name)
                if name in ('Task', 'Agent') and b.get('id'):
                    call = dict(id=b['id'],start=stamp,role=clip(str(args.get('name') or
                        args.get('subagent_type') or 'agent'))[:48],
                        agent_type=clip(str(args.get('subagent_type') or ''))[:60],
                        desc=clip(str(args.get('description') or '委派子任务')))
                    self.calls[call['id']] = call
                    turn['calls'].append(call)
                elif name == 'SendMessage' and (args.get('to') or args.get('recipient')):
                    emit('发送请求', '发送至 '+str(args.get('to') or args.get('recipient')))
            stop = msg.get('stop_reason')
            if stop in ('end_turn', 'stop_sequence', 'max_tokens', 'refusal'):
                turn['state'] = '完成' if stop in ('end_turn','stop_sequence') else '中断'
                emit(turn['state'],turn['state'])
            elif blocks:
                turn['state'] = '运行中'
        if kind == 'system' and d.get('subtype')=='turn_duration' and turn['state']=='运行中':
            turn['state']='完成'
            emit('完成','完成')


def claude_groups(files):
    from types import SimpleNamespace
    by_agent, by_call = {}, {}
    for f in files:
        if f.child:
            by_agent[(f.session,f.agent)] = f
            if f.meta.get('toolUseId'):
                by_call[(f.session,f.meta['toolUseId'])] = f

    for root in files:
        if root.child:
            continue
        for turn in root.turns:
            group, seen = [], set()

            def visit(a, path, nick, depth, role=''):
                events = [dict(e,src=path) for e in a['events']]
                group.append((SimpleNamespace(pathName=path, nick=nick, role=role),dict(a,events=events)))
                if depth >= 16:
                    return
                for i, call in enumerate(a['calls'],1):
                    if call['id'] in seen:
                        continue
                    seen.add(call['id'])
                    child = (by_call.get((root.session,call['id'])) or
                             by_agent.get((root.session,call.get('agent'))))
                    sub = child.turns[0].copy() if child and child.turns else dict(
                        start=call['start'],last=call['start'],events=[],state='运行中',calls=[])
                    sub["start"]=min(sub["start"],call["start"])
                    role = re.sub(r'[^\w.-]+','_',call['role']) or 'agent'
                    dest = f'{path}/{role}-{i}'
                    events.append(dict(time=call['start'],kind='派工',src=path,dst=dest,text=call['desc']))
                    if call.get('end'):
                        sub.update(state=call['status'],last=max(sub['last'],call['end']))
                        events.append(dict(time=call['end'],kind='回传',src=dest,dst=path,
                                           text='子任务'+call['status']))
                    visit(sub,dest,call['role'],depth+1,call['agent_type'])

            visit(turn,'/root','Claude Code',0)
            uid = 'claude_'+root.session+'_'+turn['key']
            row = dict(id=uid,runtime='claude',project=root.title or Path(root.cwd).name or 'Claude Code',
                       cwd=root.cwd,title=turn['title'],start=turn['start'],count=len(group),
                       last=max(a['last'] for _,a in group),active=any(a['state']=='运行中' for _,a in group))
            yield row,group


class TitleIndex(Log):
    def __init__(self,path):
        super().__init__(path)
        self.names={}

    def accept(self,p):
        self.names[p['id']]=p['thread_name']


# Only these public function names may leave a reporting computer. Infer
# from the declared role first, then the agent's own task name (not its parent).
FUNCTIONS = (
    ("安全审查", "security|compliance|安全|合规"),
    ("代码审查", "reviewer|review|audit|审查|评审"),
    ("代码探索", "explore|explorer|scout|探索|查阅"),
    ("架构设计", "architect|architecture|架构"),
    ("产品规划", "product|planner|plan|产品|规划"),
    ("交互设计", "ux|design|designer|体验设计|交互设计"),
    ("性能优化", "performance|perf|benchmark|性能"),
    ("测试验证", "quality|qa|test|tests|testing|verify|verification|validator|测试|验证"),
    ("文档编写", "doc|docs|documentation|writer|guides|文档|指南"),
    ("版本发布", "release|packaging|publish|发布|打包"),
    ("部署运维", "devops|ops|deploy|infra|deployment|部署|运维"),
    ("数据采集", "collector|reporter|telemetry|采集|上报"),
    ("协议对接", "protocol|mcp|协议"),
    ("图形渲染", "visualization|graph|canvas|render|渲染|可视化"),
    ("数据同步", "sync|relay|同步"),
    ("后台服务", "service|daemon|后台服务"),
    ("服务端开发", "backend|server|api|hub|服务端|后端|接口"),
    ("移动端开发", "ipad|iphone|ios|mobile|android|移动端"),
    ("桌面端开发", "desktop|macos|mac|native|桌面"),
    ("前端开发", "frontend|ui|web|client|前端|界面开发"),
    ("数据存储", "data|db|database|storage|数据库|存储"),
    ("问题排查", "debug|diagnostics|排查"),
    ("信息调研", "research|researcher|调研"),
    ("任务协调", "lead|coordinator|orchestrator|协调"),
    ("代码实现", "coder|developer|implementation|engineer|实现|开发"),
)
RULES = [(name, re.compile(r'(?<![a-z0-9])(?:'+pattern+r')(?![a-z])',re.I))
         for name,pattern in FUNCTIONS]


def agent_function(node):
    if node['path']=='/root':
        return '主控协调'
    for value in (node.get('role'),node['path'].rsplit('/',1)[-1],node.get('nick')):
        if not isinstance(value,str) or not value:continue
        text=re.sub(r'([a-z])([A-Z])',r'\1 \2',value[:128])
        for label,pattern in RULES:
            if pattern.search(text):return label
    return '通用执行'


def agent_names(nodes):
    counts, names = {}, {}
    for node in sorted(nodes,key=lambda n:(n['start'],n['path'])):
        label=agent_function(node)
        rank=counts[label]=counts.get(label,0)+1
        names[node['path']]=label if rank==1 else f'{label} {rank}'
    return names


class Store:
    CACHE_BYTES=8*1024*1024
    CACHE_ENTRIES=12
    def __init__(self, names=None):
        self.names=names
        self.claude={};self.files={};self.cache={};self.rev=0;self.index=TitleIndex(HOME/'session_index.jsonl')
    def scan(self):
        dirty=False
        paths=set()
        if RUNTIME in ('codex','all'):
            try:dirty=self.index.update()
            except FileNotFoundError:
                if self.index.pos:
                    self.index=TitleIndex(self.index.path)
                    dirty=True
            except OSError:pass
            paths=set((HOME/'sessions').glob('**/rollout-*.jsonl'))
        if RUNTIME in ('claude','all'):
            projects=CLAUDE_HOME/'projects'
            sessions=set(projects.glob('*/*.jsonl')) | set(projects.glob('*/*/subagents/agent-*.jsonl'))
            for path in self.claude.keys()-sessions:
                del self.claude[path]
                dirty=True
            for path in sessions:
                try:dirty=self.claude.setdefault(path,ClaudeLog(path)).update() or dirty
                except OSError:continue
        for path in self.files.keys()-paths: del self.files[path];dirty=True
        for path in paths:
            try:dirty=self.files.setdefault(path,Log(path)).update() or dirty
            except OSError:continue
        if self.names and self.names.changed():dirty=True
        if dirty or not self.rev:
            self.rev+=1;self.cache={}
            logs={f.id:f for f in self.files.values() if f.id and not f.skip}
            groups={}
            for f in logs.values():
                root=f
                chain=[]
                for _ in range(24):
                    if root.parent not in logs:break
                    chain.append(root)
                    root=logs[root.parent]
                path=root.pathName
                for child in reversed(chain):
                    path=path+'/'+child.id[:12] if child.inferred else child.pathName
                if path!=f.pathName:
                    for turn in f.turns.values():
                        for event in turn['events']:
                            if event['src']==f.pathName:event['src']=path
                    f.pathName=path
                for key,a in f.turns.items():
                    groups.setdefault((root.id,key),[]).append((f,a))
            self.groups={};self.rows=[]
            for (rid,key),group in groups.items():
                root=logs[rid];title=self.index.names.get(rid) or Path(root.cwd).name or rid[:12]
                group.sort(key=lambda x:(x[0]!=root,x[1]['start']))
                first=group[0][1];uid=rid+'_'+key
                row=dict(id=uid,runtime='codex',project=title,cwd=root.cwd,title=first['title'] or title,start=first['start'],last=max(a['last'] for f,a in group),count=len(group),
                    active=any(a['state']=='运行中' for f,a in group))
                self.groups[uid]=group
                self.rows.append(row)
            for row,group in claude_groups(self.claude.values()):
                self.groups[row['id']]=group
                self.rows.append(row)
            if self.names:
                for row in self.rows:self.names.apply(row)
            self.rows.sort(key=lambda r:r['last'],reverse=True)
    def detail(self,uid):
        nodes=[];events=[]
        for f,a in self.groups.get(uid,[]):
            nodes.append(dict(path=f.pathName,nick=f.nick,role=f.role,model=a.get('model') or '',state=a['state'],last=a['last'],start=a['start'],tools=sum(e['kind']=='工具' for e in a['events'])))
            events.extend(a['events'])
        events.sort(key=lambda e:e['time'])
        names=agent_names(nodes)
        for node in nodes:node['nick']=names[node['path']]
        return dict(nodes=nodes,events=events)
    def data(self,uid):
        if uid not in self.groups:uid=''
        if uid in self.cache:
            return self.cache[uid]
        payload=json.dumps(dict(rev=self.rev,rows=self.rows,**self.detail(uid)),ensure_ascii=False).encode()
        if len(payload)<=self.CACHE_BYTES:
            while self.cache and (len(self.cache)>=self.CACHE_ENTRIES or
                                  sum(map(len,self.cache.values()))+len(payload)>self.CACHE_BYTES):
                del self.cache[next(iter(self.cache))]
            self.cache[uid]=payload
        return payload

def dashboard(store,uid):
    """Build a bounded overview from one revision. Namespaces also isolate identical /root paths."""
    if uid=='@first:':
        return store.data(store.rows[0]['id'] if store.rows else '')
    if not uid.startswith('@all:'):
        return store.data(uid)
    import hashlib
    wanted=uid[5:]
    def priority(r):
        return (r['id']==wanted, bool(r.get('active') and not r.get('stale')), r.get('last',r['start']))
    tasks=sorted(store.rows, key=priority, reverse=True)[:4]
    nodes=[];events=[];clusters=[]
    for row in tasks:
        key='g'+hashlib.sha256(row['id'].encode()).hexdigest()[:16]
        info=store.detail(row['id'])
        if not info['nodes']:continue
        clusters.append(dict(key=key,id=row['id'],partial=len(info['events'])>120 or len(info['nodes'])>128 or bool(row.get('truncated'))))
        def address(path):
            return key+path if path.startswith('/') else key+'/'+path
        for n in info['nodes'][:128]:
            nodes.append(dict(n,cluster=key,path=address(n['path'])))
        for e in info['events'][-120:]:
            events.append(dict(e,cluster=key,src=address(e['src']),dst=address(e['dst']) if e['dst'] else ''))
    events.sort(key=lambda e:(e['time'],e['cluster']))
    return json.dumps(dict(rows=store.rows,nodes=nodes,events=events,rev=store.rev,
                           clusters=clusters,sync=getattr(store,'sync',None)),ensure_ascii=False).encode()


URI='ui://flowscope/dashboard.html'
MIME='text/html;profile=mcp-app'
RESOURCE=dict(uri=URI,name='FlowScope',mimeType=MIME)
def widget():
    page=Path(__file__).with_name('index.html').read_text()
    bridge=Path(__file__).with_name('bridge.js').read_text()
    return page.replace('/*BOOT*/ startLocal()',bridge).replace('/*READ*/ localRead(key)','embedded(key)').replace('本地只读','插件只读')

def tool(name,description,props,ui=None):
    obj=dict(name=name,description=description,inputSchema=dict(type='object',properties=props,additionalProperties=False),annotations=dict(readOnlyHint=True,destructiveHint=False,openWorldHint=False))
    if ui:obj['_meta']=dict(ui=ui)
    return obj
ARGS=dict(runtime=dict(type='string',enum=['all','codex','claude']),project=dict(type='string',description='Filter by project name or working directory. Omit for all projects.'),task_id=dict(type='string'))
TOOLS=[tool('show_flow','Show the latest or a specified Codex or Claude Code task as a live agent graph.',ARGS,dict(resourceUri=URI)),tool('list_flows','List recent Codex or Claude Code task IDs and agent counts. No message contents.',dict(project=ARGS['project'],runtime=ARGS['runtime'])),tool('flow_data','Read dashboard data for the interactive view.',dict(task_id=dict(type='string'),revision=dict(type='integer')),dict(visibility=['app']))]

def mcp(req,store):
    method=req.get('method');p=req.get('params') or {}
    if 'id' not in req:return
    out=dict(jsonrpc='2.0',id=req['id'])
    if method=='initialize':
        v=p.get('protocolVersion')
        result=dict(protocolVersion=v if v in ['2024-11-05','2025-03-26','2025-06-18','2025-11-25'] else '2025-11-25',serverInfo=dict(name='FlowScope',version='3.0.0'),capabilities=dict(tools={},resources={}))
    elif method=='tools/list':result=dict(tools=TOOLS)
    elif method=='ping':result={}
    elif method=='resources/list':result=dict(resources=[RESOURCE])
    elif method=='resources/templates/list':result=dict(resourceTemplates=[])
    elif method=='resources/read' and p.get('uri')==URI:result=dict(contents=[dict(RESOURCE,text=widget(),_meta=dict(ui=dict(prefersBorder=True)))])
    elif method=='tools/call' and p.get('name') in [t['name'] for t in TOOLS]:
        name=p['name'];args=p.get('arguments') or {}
        store.scan()
        query=str(args.get('project','')).strip().casefold()
        rows=[r for r in store.rows if query in ('','all') or query in r['project'].casefold() or query in r['cwd'].casefold()]
        rows=[r for r in rows if args.get('runtime','all') in ('all',r['runtime'])]
        uid=args.get('task_id') or (rows[0]['id'] if rows else '')
        if name=='show_flow' and uid and not any(r['id']==uid for r in rows):
            uid=''
        meta={}
        if name=='flow_data':
            uid=args.get('task_id','')
            meta['snapshot']=dict(unchanged=True) if args.get('revision')==store.rev else json.loads(dashboard(store,uid))
            text='FlowScope dashboard'
        elif name=='list_flows':
            text=json.dumps([{k:r[k] for k in ('id','start','count','runtime','deviceLabel','stale') if k in r} for r in rows[:30]])
        else:
            data=store.detail(uid)
            meta['task_id']=uid
            row=next((r for r in rows if r['id']==uid),{})
            source='Claude Code' if row.get('runtime')=='claude' else 'Codex'
            if row.get('deviceLabel'):source+=' · '+row['deviceLabel']
            if row.get('stale'):source+=' · 上次快照'
            text='FlowScope · '+source+' · '+str(len(data['nodes']))+' Agent · '+str(sum(bool(e['dst']) for e in data['events']))+' 条通信\n'+'\n'.join(n['path']+' · '+n['state']+' · '+(n.get('role') or ('主控' if n['path']=='/root' else '子 Agent')) for n in data['nodes'])
            if not data['nodes']:text='没有匹配任务。可指定 project=all。'
        result=dict(content=[dict(type='text',text=text)],_meta=meta)
    else:return dict(out,error=dict(code=-32601,message='Unsupported method or resource'))
    return dict(out,result=result)

def lines(store,raw=False):
    for line in sys.stdin.buffer:
        try:
            req=json.loads(line)
            if raw:
                store.scan()
                uid=req.get('task','')
                result=dict(unchanged=True) if req.get('rev')==store.rev else json.loads(dashboard(store,uid))
            else:result=mcp(req,store)
            if result is not None:print(json.dumps(result,ensure_ascii=False),flush=True)
        except (TypeError,ValueError,AttributeError,KeyError):
            print('{"jsonrpc":"2.0","id":null,"error":{"code":-32602,"message":"Invalid parameters"}}',flush=True)

def ssh(host,mode):
    if not re.fullmatch(r'[a-zA-Z0-9_][a-zA-Z0-9_.@-]*',host):raise ValueError('Invalid SSH alias')
    return ['/usr/bin/ssh','-T','-oBatchMode=yes','-oStrictHostKeyChecking=yes','-oConnectTimeout=6',host,'python3 -I -B FlowScope-v3.0.0/src/monitor.py '+mode]

def run():
    import subprocess
    if '--pipe' in sys.argv:return lines(Store(),True)
    if '--stdio-local' in sys.argv:
        # Keep the standalone SSH helper independent of the sync package.
        root=Path(os.environ.get('FLOWSCOPE_CONFIG_DIR') or Path.home()/'.config/flowscope')
        if not (root/'reporter.json').exists():return lines(Store())
        sys.argv.append('--stdio')
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    import fs_sync
    config=fs_sync.config_dir()/'ssh-host'
    hostalias=os.environ.get('FLOWSCOPE_SSH','') or (config.read_text().strip() if config.exists() else '')
    # The Swift client restores its own Keychain entry via a private pipe.
    # CLI, Web and MCP keep their existing credential files and source selection.
    native=None
    if '--native-reader' in sys.argv and '--native' in sys.argv and not os.getenv('FLOWSCOPE_SSH'):
        native=json.loads(sys.stdin.buffer.readline(4096))
        hostalias=''
    settings={'mode':'server'} if native is not None else fs_sync.client_settings()
    if settings and (fs_sync.reporter_here() or not os.environ.get('FLOWSCOPE_SSH')):
        if settings['mode']!='ssh':hostalias=''
        elif not hostalias:raise ValueError('Choose a host with Remote.command')
    def create_store():
        if not hostalias and settings.get('mode') in ('server','hybrid'):
            local=Store(fs_sync.LocalNames()) if settings['mode']=='hybrid' and not settings.get('this_device') else None
            return fs_sync.ClientStore(local,RUNTIME,settings,native=native).start()
        return Store(None if hostalias else fs_sync.LocalNames())
    store=create_store()
    if '--stdio' in sys.argv:
        if hostalias:
            cmd=ssh(hostalias,'--stdio-local')
            os.execv(cmd[0],cmd)
        if isinstance(store,fs_sync.ClientStore):store._first.wait(2)
        try:return lines(store)
        finally:
            if isinstance(store,fs_sync.ClientStore):store.close()
    remote=subprocess.Popen(ssh(hostalias,'--pipe'),stdin=subprocess.PIPE,stdout=subprocess.PIPE) if hostalias else None
    lock=threading.Lock()
    indexed=threading.Event()
    initial_ok=False
    token=secrets.token_urlsafe(24)
    view=secrets.token_urlsafe(12)
    template=Path(__file__).with_name('index.html').read_text()
    def page():
        if remote:
            return template.replace('本地只读','SSH 远程只读').encode()
        html=template.replace('<main>', f'<main data-settings="true" data-view="{view}">', 1)
        if isinstance(store,fs_sync.ClientStore) and store.mode=='server':
            html=html.replace('本地只读','服务器快照').replace('正在索引本地会话','正在读取上报快照')
        return html.encode()
    def select_source():
        # Called under lock. A reporter can appear while the initial scan is
        # running, even before the first background refresh.
        nonlocal store,view
        if isinstance(store,fs_sync.ClientStore):
            if store.local and fs_sync.reporter_here():
                store.scan()  # Drops the local side of a hybrid reader.
        elif fs_sync.reporter_here():
            before=store.rev
            view=secrets.token_urlsafe(12)
            store=fs_sync.ClientStore(None,RUNTIME,{'mode':'server'}).start()
            store.rev=before

    class Handler(BaseHTTPRequestHandler):
        def log_message(self,*args):pass
        def ready(self):
            # Only static HTML and connection metadata can bypass cold indexing.
            if remote:return True
            indexed.wait()
            if initial_ok:return True
            self.send_error(503)
            return False
        def valid_connection_request(self, path='connection', action='settings'):
            return (not remote and self.path == base+path and
                    self.headers.get_all('Host') == [host] and
                    self.headers.get_all('X-FlowScope') == [action] and
                    self.headers.get('Sec-Fetch-Site','none') in ('none','same-origin') and
                    self.headers.get('Origin','http://'+host) == 'http://'+host)
        def connection_reply(self, code, **obj):
            data=json.dumps(obj,ensure_ascii=False).encode()
            self.send_response(code)
            self.send_header('Content-Type','application/json; charset=utf-8')
            self.send_header('Cache-Control','no-store')
            self.send_header('X-Content-Type-Options','nosniff')
            self.send_header('Content-Length',str(len(data)))
            self.end_headers()
            self.wfile.write(data)
        def rename(self, values):
            if set(values) != {'id','name'} or not isinstance(values['id'],str):
                return self.connection_reply(400)
            uid=values['id']
            name=fs_sync.task_name(values['name'])
            with lock:
                if self.headers.get_all('X-FlowScope-View') != [view]:
                    return self.connection_reply(409)
                row=next((r for r in store.rows if r['id']==uid),None)
                if not row or not row.get('canRename'):
                    return self.connection_reply(403)
                if row.get('origin')!='server':
                    local=store.local if isinstance(store,fs_sync.ClientStore) else store
                    if fs_sync.reporter_here() or not local or not local.names:
                        return self.connection_reply(403)
                    local.names.save(uid,name)
                    store.scan()
                    return self.connection_reply(200)
                reader=store.reader
            # Never block unrelated snapshot polls on a network operation.
            code,_,_=fs_sync.exchange(reader,rename=dict(id=uid,name=name))
            return self.connection_reply(code if code in (200,400,401,403,404,409,429) else 502)
        def do_POST(self):
            nonlocal store,view,native
            rename=self.valid_connection_request('task-name','rename')
            if not rename and not self.valid_connection_request():
                self.send_error(403)
                return
            if not self.ready():return
            lengths=self.headers.get_all('Content-Length',[])
            if ('Transfer-Encoding' in self.headers or self.headers.get_content_type()!='application/json'
                or len(lengths)!=1 or not re.fullmatch('[1-9][0-9]{0,3}',lengths[0]) or int(lengths[0])>8192):
                self.send_error(400)
                return
            try:
                values=json.loads(self.rfile.read(int(lengths[0])))
                if not isinstance(values,dict):raise ValueError()
                if rename:
                    try:return self.rename(values)
                    except OSError:return self.connection_reply(503)
                if type(values.get('save')) is not bool:raise ValueError()
            except (ValueError,RecursionError):
                return self.connection_reply(400,error='请检查连接参数')
            try:
                action=values.get('pair')
                if action is not None:
                    result=fs_sync.pair_request(values.get('host'),values.get('port'),action,values.get('param'))
                    if action=='claim' or not result:
                        return self.connection_reply(200 if result else 202,**result)
                    values['token']=result['token']
                    values['save']=True
                reader,total=fs_sync.verified_reader(values.get('host'),values.get('port'),values.get('token',''))
            except ValueError as err:
                return self.connection_reply(400,error=str(err))
            if values['save']:
                settings={'mode':'server'}
                try:
                    with lock:
                        if '--native' in sys.argv and values.get('sessionOnly') is True:
                            native=reader
                        else:
                            fs_sync.write_config('reader',reader)
                            fs_sync.write_config('client',settings)
                            native=None
                        previous=store
                        view=secrets.token_urlsafe(12)
                        store=fs_sync.ClientStore(None,RUNTIME,settings,native=native).start()
                        store.rev=previous.rev
                        store.scan()
                        if isinstance(previous,fs_sync.ClientStore):
                            previous.close()
                except OSError:
                    return self.connection_reply(500,error='无法写入查看配置')
            self.connection_reply(200,devices=total)
        def do_GET(self):
            if self.valid_connection_request():
                info = fs_sync.connection_info(native or None)
                info["sync"] = store._incoming[0] if isinstance(store,fs_sync.ClientStore) else ""
                return self.connection_reply(200,**info)
            if self.headers.get('Host')!=host or self.path.split('?')[0]!=base or self.headers.get('Sec-Fetch-Site')=='cross-site':
                self.send_error(404);return
            mime='text/html'
            if '?' in self.path:
                if not self.ready():return
                # The network worker is already fetching. Wait briefly without
                # holding the store lock, then use the current source under lock.
                client=store
                if isinstance(client,fs_sync.ClientStore) and client.mode=='server':
                    client._first.wait(0.35)
                from urllib.parse import unquote
                uid=unquote(self.path.split('?',1)[1])
                previous=self.headers.get('If-None-Match','').strip('"')
                with lock:
                    if remote:
                        try:
                            remote.stdin.write(json.dumps(dict(task=uid,rev=int(previous or 0))).encode()+b'\n');remote.stdin.flush()
                            data=remote.stdout.readline()
                            obj=json.loads(data)
                            if obj.get('unchanged'):self.send_response(304);self.end_headers();return
                            tag='"'+str(obj['rev'])+'"'
                        except (ValueError,OSError):self.send_error(503);return
                    else:
                        select_source()
                        if isinstance(store,fs_sync.ClientStore) and store.mode=='server':
                            store.scan()  # Adopt a completed pull before checking the ETag.
                        tag='"'+str(store.rev)+'"'
                        if previous==str(store.rev):
                            self.send_response(304);self.end_headers();return
                        data=dashboard(store,uid)
                mime='application/json'
            else:data=page()
            self.send_response(200)
            if mime=='application/json':self.send_header('ETag',tag)
            self.send_header('Content-Type',mime+'; charset=utf-8')
            self.send_header('Content-Length',str(len(data)))
            self.send_header('Cache-Control','no-store')
            self.send_header('Referrer-Policy','no-referrer')
            self.send_header('Content-Security-Policy',"default-src 'self'; img-src 'self' data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'")
            self.end_headers()
            try:self.wfile.write(data)
            except (BrokenPipeError,ConnectionResetError):pass  # Superseded task read.
    server=ThreadingHTTPServer(('127.0.0.1',0),Handler)
    host='127.0.0.1:'+str(server.server_port);base='/'+token+'/'
    url='http://'+host+base
    shutdown=threading.Event()
    def watch():
        nonlocal store,initial_ok
        # A failed index never becomes visible. Return 503 until a fresh
        # index succeeds, without requiring the native viewer to relaunch.
        while not initial_ok:
            try:
                store.scan()
                initial_ok=True
            except Exception as error:
                print('Initial index unavailable, retrying:',type(error).__name__,file=sys.stderr)
            finally:
                indexed.set()
            if not initial_ok:
                if shutdown.wait(1):return
                if isinstance(store,fs_sync.ClientStore):store.close()
                store=create_store()
        while not shutdown.wait(1):
            with lock:
                select_source()
                store.scan()
    if not remote:
        threading.Thread(target=watch,daemon=True).start()
    print(url,flush=True)
    if '--native' in sys.argv:
        threading.Thread(target=lambda:(sys.stdin.read(),server.shutdown()),daemon=True).start()
    else:
        import webbrowser
        webbrowser.open(url)
    try:server.serve_forever()
    except KeyboardInterrupt:pass
    finally:
        shutdown.set()
        server.server_close()
        if remote:remote.terminate()
        if isinstance(store,fs_sync.ClientStore):store.close()
if __name__=='__main__':run()
