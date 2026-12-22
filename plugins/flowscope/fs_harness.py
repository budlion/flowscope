"""Opt-in spans for CLI, SDK and hook-based agents. Never interpret log text as commands."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
from datetime import datetime, timezone
from types import SimpleNamespace

NAMES = {
    'codex':'Codex', 'claude':'Claude Code', 'dsh':'DSH', 'antigravity':'Antigravity',
    'gemini':'Gemini CLI', 'opencode':'OpenCode', 'cursor':'Cursor', 'copilot':'Copilot CLI',
    'kimi':'Kimi Code', 'qwen':'Qwen Code', 'pi':'Pi', 'aider':'Aider', 'cline':'Cline',
    'goose':'Goose', 'amp':'Amp', 'droid':'Droid', 'hermes':'Hermes', 'openclaw':'OpenClaw',
    'windsurf':'Windsurf', 'custom':'Custom',
}
ID = re.compile(r'[A-Za-z0-9_.-]{1,96}')
MAX_BYTES = 2 * 1024 * 1024

# Public diagnostics are categorical. No session, span, path or call IDs.
UNLINKED = frozenset(('no-id','directory','interval','waiting','ambiguous','missing',
                       'filtered','unsupported','limit','span','conflict'))
LINKED = frozenset(('explicit','output'))


def valid_trace(node):
    if 'trace' not in node:
        return True  # Earlier snapshots did not carry diagnostics.
    role, trace = node.get('role'), node['trace']
    if not isinstance(role, str) or not isinstance(trace, str) or node.get('path') == '/root':
        return False
    prefix, _, runtime = role.partition(':')
    return runtime in NAMES and ((prefix == 'cli' and trace in UNLINKED)
                                 or (prefix == 'cli-linked' and trace in LINKED))


def directory():
    return Path(os.environ.get('FLOWSCOPE_CONFIG_DIR') or Path.home()/'.config/flowscope')/'harness'


def token(value):
    return isinstance(value,str) and ID.fullmatch(value) is not None


def append(record):
    base=directory()
    base.mkdir(mode=0o700,parents=True,exist_ok=True)
    if base.is_symlink() or not token(record['trace']):raise ValueError('Invalid harness location or ID')
    path=base/('trace-'+record['trace']+'.jsonl')
    flags=os.O_WRONLY|os.O_APPEND|os.O_CREAT|getattr(os,'O_NOFOLLOW',0)
    with os.fdopen(os.open(path,flags,0o600),'ab',buffering=0) as f:
        f.write((json.dumps(dict(record,time=datetime.now(timezone.utc).isoformat()),separators=(',',':'))+'\n').encode())


def main(args):
    import secrets, subprocess
    parser=argparse.ArgumentParser(prog='flowscope trace',description='Wrap an explicit command. No arguments or output are recorded.')
    parser.add_argument('runtime',choices=list(NAMES))
    parser.add_argument('command',nargs=argparse.REMAINDER)
    opts=parser.parse_args(args)
    cmd=opts.command
    if cmd[:1]==['--']:cmd=cmd[1:]
    if not cmd:parser.error('Expected a command after --')
    trace=os.getenv('FLOWSCOPE_TRACE_ID')
    parent=os.getenv('FLOWSCOPE_PARENT_ID')
    if not token(trace) or not token(parent):
        trace,parent=secrets.token_hex(16),''
    span=secrets.token_hex(12)
    attrs=dict(trace=trace,span=span)
    append(dict(attrs,event='start',parent=parent,runtime=opts.runtime,cwd=os.getcwd()))
    result='error'
    try:
        env=dict(os.environ,FLOWSCOPE_TRACE_ID=trace,FLOWSCOPE_PARENT_ID=span)
        env.pop('FLOWSCOPE_DEEPSEEK_API_KEY',None)
        status=subprocess.call(cmd,env=env)
        result='end' if status==0 else 'cancel' if status<0 or status==130 else 'error'
        return status if status>=0 else 128-status
    except KeyboardInterrupt:
        result='cancel'
        return 130
    finally:
        append(dict(attrs,event=result))


def records(path):
    # Keep complete lines only and never follow symbolic links.
    if path.is_symlink() or not path.is_file() or path.stat().st_size>MAX_BYTES:return
    with path.open('rb') as f:
        for raw in f.read(MAX_BYTES).splitlines(keepends=True):
            if not raw.endswith(b'\n') or len(raw)>8192:continue
            try:
                e=json.loads(raw)
                if not isinstance(e,dict) or not token(e.get('span')) or not token(e.get('trace')):continue
                t=datetime.fromisoformat(e['time'].replace('Z','+00:00'))
                if t.tzinfo is None:continue
                e['time']=t.astimezone(timezone.utc).isoformat(timespec='microseconds')
            except (TypeError,KeyError,AttributeError,ValueError,OverflowError,RecursionError):
                continue
            yield e


def project(path):
    trace=None
    spans,ends,prices={},{},{}
    for e in records(path):
        if not trace:trace=e['trace']
        if trace!=e['trace']:continue
        key=e['span']
        if e.get('event')=='start':
            if key in spans or len(spans)>=512:continue
            provider=e.get('runtime')
            parent=e.get('parent','')
            if not isinstance(provider,str) or provider not in NAMES or (parent!='' and not token(parent)):continue
            cwd=e.get('cwd','')
            if not isinstance(cwd,str) or len(cwd)>2048 or '\x00' in cwd:continue
            spans[key]=(provider,parent,e['time'],cwd)
        elif e.get('event') in ('end','error','cancel'):
            if key in ends:continue
            ends[key]=(e['event'],e['time'])
            # The hook explicitly reports this span's own cost, excluding descendants.
            amount=e.get('ownCost')
            if type(amount) in (int,float) and 0<=amount<=1e8 and e.get('currency') in ('CNY','USD'):
                prices[key]=(amount,e['currency'])
    roots=[k for k,v in spans.items() if not v[1]]
    if len(roots)!=1:return
    root=roots[0]
    runtime,_,start,cwd=spans[root]
    short=lambda value:hashlib.sha256(value.encode()).hexdigest()[:24]
    uid='trace_'+short(trace)
    group=[]
    children={}
    for k,(_,p,_,_) in spans.items():children.setdefault(p,[]).append(k)

    def visit(key,path,parent,depth):
        provider,_,stamp,folder=spans[key]
        if depth>32 or (folder and folder!=cwd):return
        label=NAMES[provider]
        reason,end=ends.get(key,('',''))
        if end<stamp:reason=end=''
        state={'end':'已返回','error':'失败','cancel':'中断'}.get(reason,'已请求')
        if not parent:state={'end':'完成','error':'失败','cancel':'中断'}.get(reason,'运行中')
        events=[dict(src=parent or path,dst=path if parent else '',kind='调用' if parent else '启动',time=stamp,text=label)]
        if end:
            kind={'end':'返回','error':'调用失败','cancel':'调用中断'}[reason] if parent else state
            events.append(dict(src=path,dst=parent,time=end,kind=kind,text=label))
        node=SimpleNamespace(pathName=path,nick=label,role='',harness=provider if parent else '')
        turn=dict(start=stamp,last=end or stamp,state=state,events=events)
        if end and key in prices:turn['own_cost']=prices[key]
        group.append((node,turn))
        for child in children.get(key,[]):
            t=spans[child][2]
            if stamp<=t and (not end or t<=end):
                visit(child,path+'/span-'+short(child),path,depth+1)
    visit(root,'/root','',0)
    row=dict(id=uid,runtime=runtime,cwd=cwd,project=Path(cwd).name or NAMES[runtime],
             title=NAMES[runtime]+' · '+start[5:16].replace('T',' '),count=len(group),
             start=start,last=max(t['last'] for _,t in group),active=group[0][1]['state']=='运行中')
    return row,group


class Harness:
    def __init__(self):
        self.files={}
    def scan(self,runtime):
        changed=False
        try:
            base=directory()
            if base.is_symlink():
                changed=bool(self.files)
                self.files.clear()
                return changed
            paths=sorted((p.stat().st_mtime_ns,p.stat().st_size,p.stat().st_ino,p)
                         for p in base.glob('*.jsonl') if p.is_file() and not p.is_symlink())[-256:]
        except OSError:return False
        keep={}
        for m,s,i,path in paths:
            key=(m,s,i,path,runtime)
            if key in self.files:
                keep[key]=self.files[key]
                continue
            try:entry=project(path)
            except OSError:continue
            keep[key]=entry if entry and runtime in ('all',entry[0]['runtime']) else None
            changed=True
        changed=changed or self.files.keys()!=keep.keys()
        self.files=keep
        return changed
    def groups(self):
        for entry in self.files.values():
            if entry is not None:yield entry
