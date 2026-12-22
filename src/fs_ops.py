"""Typed delivery evidence. No command, path, prompt or raw tool result is accepted."""
import argparse
import json
import re
import time
from pathlib import Path

import fs_sync
from fs_sync import task_id, write_config

TYPES = ('build', 'design', 'research', 'review', 'test', 'release', 'other')
STATES = ('success', 'pending', 'failure', 'unknown')
RESOURCES = {'diskFreeBytes','diskTotalBytes','memoryBytes','availableMemoryBytes','cacheBytes','cpuCount','load1'}


def number(n):
    return type(n) in (int, float) and 0 <= n <= 2**60


def valid(data):
    if not isinstance(data,dict) or not data:return False
    for k,v in data.items():
        if k=='partialCost':
            if type(v) is not bool or 'agents' not in data:return False
        elif k=='providers':
            from fs_harness import NAMES
            if (not isinstance(v,dict) or not isinstance(data.get('agents'),dict)
                    or set(v)!=set(data['agents'])
                    or any(not isinstance(name,str) or name not in NAMES for name in v.values())):return False
        elif k in ('pushed','dirty','cleaned','waiting'):
            if v is not None and type(v) is not bool:return False
        elif k in ('retries','conflicts','captured','passed','total'):
            if type(v) is not int or not 0<=v<10**11:return False
        elif k=='commit':
            if v is not None and not (isinstance(v,str) and re.fullmatch('[a-f0-9]{12}',v)):return False
        elif k=='category':
            if v not in TYPES:return False
        elif k=='outcome':
            if v not in ('accepted','rejected','unknown'):return False
        elif k=='agents':
            if not isinstance(v,dict) or not 1<=len(v)<=128:return False
            if not all(re.fullmatch('[1-9][0-9]{0,3}',i) and number(a) and a<=1e8 for i,a in v.items()):return False
        elif k=='cost':
            if not number(v) or v>1e8:return False
        elif k=='currency':
            if v not in ('USD','CNY'):return False
        elif k=='github':
            if not isinstance(v,dict) or set(v)!={'pr','ci','release','deployment'}:return False
            if v['pr'] is not None and not (type(v['pr']) is int and 0<v['pr']<10**10):return False
            if v['release'] is not None and type(v['release']) is not bool:return False
            if v['ci'] not in STATES or v['deployment'] not in STATES:return False
        elif k=='resources':
            if not isinstance(v,dict) or set(v)-RESOURCES:return False
            if not all(x is None or number(x) for x in v.values()):return False
        else:return False
    if 'agents' in data and ('cost' not in data or sum(data['agents'].values())>data['cost']+.000001):return False
    return (('cost' in data)==('currency' in data) and ('passed' in data)==('total' in data)
            and data.get('passed',0)<=data.get('total',0))


def with_costs(row, group, evidence):
    """Use a reported total OR a sum of exclusive span prices. Never add both."""
    if 'cost' in evidence:return evidence
    amounts, providers, units = {},{},set()
    for i,(node,turn) in enumerate(group,1):
        if 'own_cost' not in turn:continue
        value,unit=turn['own_cost']
        units.add(unit)
        amounts[str(i)]=value
        providers[str(i)]=getattr(node,'harness','') or row['runtime']
    if not amounts or len(units)!=1:return evidence
    result=dict(evidence,cost=sum(amounts.values()),currency=units.pop(),agents=amounts,
                providers=providers,partialCost=len(amounts)!=len(group))
    return result if valid(result) else evidence


def records():
    path=fs_sync.config_dir()/'evidence.json'
    try:
        if path.is_symlink() or path.stat().st_size>1024*1024:return {}
        with path.open('rb') as f:obj=json.loads(f.read(1024*1024))
        if isinstance(obj,dict) and len(obj)<=512:
            return {key:value for key,value in obj.items() if re.fullmatch('[a-f0-9]{32}',key) and valid(value)}
    except (OSError,ValueError,RecursionError):pass
    return {}


def main(argv):
    import fs_engineering as engineering
    p=argparse.ArgumentParser(prog='flowscope evidence',description='Attach explicit evidence to a local task. Use --list for keys.')
    p.add_argument('--list',action='store_true',help='List local keys, sources and start times only')
    p.add_argument('--task',help='32-character local task key from --list')
    p.add_argument('--repo',type=Path,help='Explicitly trusted Git workspace to inspect')
    p.add_argument('--github',action='store_true',help='Read matching PR, CI, release and deployments via gh')
    p.add_argument('--category',choices=TYPES)
    p.add_argument('--outcome',choices=['accepted','rejected','unknown'])
    p.add_argument('--cost',type=float)
    p.add_argument('--agent-cost',action='append',metavar='INDEX=AMOUNT',
                   help='Allocate some of the total cost to a numbered agent (repeatable)')
    p.add_argument('--currency',choices=['USD','CNY'])
    p.add_argument('--tests',help='Verified passed/total at the current revision')
    p.add_argument('--resources',action='store_true')
    p.add_argument('--waiting',action=argparse.BooleanOptionalAction)
    p.add_argument('--cleaned',action=argparse.BooleanOptionalAction)
    p.add_argument('--remove',action='store_true')
    p.add_argument('--watch',type=int,help='Refresh this foreground task every N seconds (minimum 60)')
    args=p.parse_args(argv)
    if args.list:
        import monitor
        store=monitor.Store()
        store.scan()
        for row in store.rows[:128]:
            print(task_id(row['id']),row['runtime'],row['start'])
        return 0
    if not re.fullmatch('[a-f0-9]{32}',args.task or ''):p.error('Select a key from --list')
    if args.github and not args.repo:p.error('--github requires --repo')
    if args.watch is not None and args.watch<60:p.error('Minimum interval is 60 seconds')
    if (args.currency is None)!=(args.cost is None):p.error('Supply both currency and cost')
    agents={}
    for record in args.agent_cost or ():
        index,_,raw=record.partition('=')
        if index in agents or not re.fullmatch(r'[1-9][0-9]{0,3}',index):p.error('Expected unique INDEX=AMOUNT')
        agents[index]=float(raw)
    if agents and args.cost is None:p.error('Agent allocations require total --cost and --currency')
    if args.tests and not re.fullmatch(r'\d{1,9}/\d{1,9}',args.tests):p.error('Expected passed/total')
    if args.repo:args.repo=args.repo.resolve(strict=True)
    first=True
    while True:
        update={}
        if args.repo:
            update=engineering.inspect_workspace(args.repo,github=args.github)
            if not update.get('commit'):p.error('No committed Git workspace at this location')
        if args.resources:update['resources']=engineering.local_resources()
        data=records()
        prev=data.pop(args.task,{})
        if not args.remove:
            if update.get('commit') and update['commit']!=prev.get('commit'):
                prev={k:v for k,v in prev.items() if k in ('category','currency','cost')}
            if first:
                for k in ('category','outcome','cost','currency','cleaned','waiting'):
                    if getattr(args,k) is not None:update[k]=getattr(args,k)
                if args.cost is not None:prev.pop('agents',None)
                if agents:update['agents']=agents
                if args.tests:
                    update['passed'],update['total']=map(int,args.tests.split('/'))
            if not update:p.error('Provide delivery evidence or use --remove')
            result=dict(prev,**update,captured=int(time.time()))
            if not valid(result):p.error('Invalid evidence')
            data[args.task]=result
        write_config('evidence',dict(list(data.items())[-512:]))
        print('Evidence removed' if args.remove else 'Evidence updated',flush=True)
        if not args.watch or args.remove:return 0
        first=False
        time.sleep(args.watch)
