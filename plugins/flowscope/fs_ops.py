"""Typed delivery evidence. No command, path, prompt or raw tool result is accepted."""
import argparse
import json
import os
import re
import stat
import time
from pathlib import Path

import fs_sync
from fs_sync import task_id, write_config

TYPES = ('build', 'design', 'research', 'review', 'test', 'release', 'other')
STATES = ('success', 'pending', 'failure', 'unknown')
RESOURCES = {'diskFreeBytes','diskTotalBytes','memoryBytes','availableMemoryBytes','cacheBytes','cpuCount','load1'}


def number(n):
    return type(n) in (int, float) and 0 <= n <= 2**60


def _count(value):
    return type(value) is int and 0 <= value < 10**11


def _checks(data):
    """Allow only structured, path-free measurements from a local producer."""
    if not isinstance(data, dict) or not data:
        return False
    for key, value in data.items():
        if key in ('ci', 'tests', 'build', 'deployment'):
            if value not in STATES:
                return False
        elif key in ('passed', 'total', 'artifacts'):
            if not _count(value):
                return False
        else:
            return False
    if ('passed' in data) != ('total' in data):
        return False
    if 'total' in data:
        if data['passed'] > data['total']:
            return False
        if data.get('tests') == 'success' and (not data['total'] or data['passed'] < data['total']):
            return False
    return True


def _automation(auto, data):
    fields = {'at', 'binding', 'unmerged', 'report', 'checks'}
    if not isinstance(auto, dict) or set(auto) - {'actions'} != fields or not data.get('commit'):
        return False
    if auto['binding'] not in ('active', 'selected') or not _count(auto['at']):
        return False
    if auto['unmerged'] is not None and not _count(auto['unmerged']):
        return False
    if auto['report'] == 'matched':
        if not _checks(auto['checks']):
            return False
    elif auto['report'] not in ('off', 'missing', 'invalid', 'task', 'revision') or auto['checks'] != {}:
        return False
    if ('actions' in auto) != ('github' in data):
        return False
    if 'actions' in auto:
        actions = auto['actions']
        if not isinstance(actions, dict) or set(actions) - {'build', 'tests'} != {'artifacts', 'partial'}:
            return False
        if any(actions[k] not in STATES for k in ('build', 'tests') if k in actions):
            return False
        count = actions['artifacts']
        if type(actions['partial']) is not bool or (count is not None and not _count(count)):
            return False
        if (actions['partial'] and not count) or (count is not None and count > 100):
            return False
    return True


def _unique(pairs):
    result = dict(pairs)
    if len(result) != len(pairs):
        raise ValueError('Duplicate fields')
    return result


def _report(path, key, revision):
    """Ignore all measurements unless the complete document and both IDs match."""
    if path is None:
        return 'off', {}
    try:
        # Refuse links and special files without waiting for a FIFO writer.
        if not stat.S_ISREG(path.lstat().st_mode):
            return 'invalid', {}
        with os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK), 'rb') as stream:
            if not stat.S_ISREG(os.fstat(stream.fileno()).st_mode):
                return 'invalid', {}
            raw = stream.read(16 * 1024 + 1)
        if len(raw) > 16 * 1024:
            return 'invalid', {}
        obj = json.loads(raw, object_pairs_hook=_unique)
        if not isinstance(obj, dict):
            return 'invalid', {}
        task, commit = obj.pop('task', None), obj.pop('revision', None)
        if not _checks(obj) or not isinstance(task, str) or not re.fullmatch('[a-f0-9]{32}', task):
            return 'invalid', {}
        if not isinstance(commit, str) or not re.fullmatch('(?:[a-f0-9]{40}|[a-f0-9]{64})', commit):
            return 'invalid', {}
        if task != key:
            return 'task', {}
        if commit != revision:
            return 'revision', {}
        return 'matched', obj
    except FileNotFoundError:
        return 'missing', {}
    except (OSError, ValueError, RecursionError):
        return 'invalid', {}


def _local_task(store, directories, selected):
    # Never cd to, resolve or run Git against a path taken from a transcript.
    store.scan()
    keys = [task_id(r['id']) for r in store.rows
            if isinstance(r.get('cwd'), str) and os.path.normpath(r['cwd']) in directories
            and (task_id(r['id']) == selected if selected else r.get('active') is True)]
    if len(keys) != 1:
        raise ValueError('Expected one matching local task in this directory. Use --list and --task KEY.')
    return keys[0]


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
        elif k=='automation':
            if not _automation(v, data):return False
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
    p.add_argument('--auto', action='store_true', help='Match one active local task in exactly --repo, or verify --task there')
    p.add_argument('--report', type=Path, help='Read a trusted local CI JSON report for this task and full HEAD (--auto)')
    p.add_argument('--test-workflow', type=int, metavar='ID', help='GitHub Actions test workflow ID (--auto --github)')
    p.add_argument('--build-workflow', type=int, metavar='ID', help='GitHub Actions build workflow ID (--auto --github)')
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
    if (not args.auto or args.task is not None) and not re.fullmatch('[a-f0-9]{32}',args.task or ''):
        p.error('Select a key from --list')
    if args.auto and (not args.repo or args.remove):
        p.error('--auto requires --repo and cannot be used with --remove')
    if args.report and not args.auto:
        p.error('--report requires --auto')
    workflows = {k:v for k,v in [('tests', args.test_workflow), ('build', args.build_workflow)] if v is not None}
    if workflows and (not args.github or not args.auto or min(workflows.values()) < 1):
        p.error('Workflow IDs must be positive and require --auto --github')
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
    if args.repo:
        supplied = os.path.abspath(args.repo)
        args.repo = args.repo.resolve(strict=True)
        directories = {supplied, str(args.repo)}
    key = args.task
    if args.auto:
        import monitor
        store = monitor.Store()
    first=True
    while True:
        if args.auto:
            match = _local_task(store, directories, args.task)
            if key and key != match:
                raise ValueError('Active task changed. Restart capture for the new task.')
            key = match
        update={}
        if args.repo:
            update = engineering.inspect_workspace(args.repo, github=args.github,
                                                  automatic=args.auto, workflows=workflows)
            if not update.get('commit'):p.error('No committed Git workspace at this location')
        if args.resources:update['resources']=engineering.local_resources()
        if args.auto:
            revision = update.pop('_head')
            if first:
                pinned = revision
            elif args.task and revision != pinned:
                raise ValueError('HEAD changed for a selected task. Confirm the revision and restart capture.')
            report, checks = _report(args.report, key, revision)
            if _local_task(store, directories, args.task) != key:
                raise ValueError('Task changed during inspection. Retry for the new task.')
            engineering.confirm_revision(args.repo, revision)
            update['automation'].update(binding='selected' if args.task else 'active',
                                        at=int(time.time()), report=report, checks=checks)
        data=records()
        prev=data.pop(key,{})
        if not args.remove:
            if update.get('commit') and update['commit']!=prev.get('commit'):
                prev={k:v for k,v in prev.items() if k in ('category','currency','cost')}
            if args.repo:
                # A fresh repository sample supersedes any automatic and GitHub observations.
                prev.pop('automation', None)
                prev.pop('github', None)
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
            data[key]=result
        data = dict(list(data.items())[-512:])
        if len(json.dumps(data).encode()) > 1024 * 1024:
            p.error('Evidence store full. Remove older records before retrying.')
        write_config('evidence', data)
        if args.auto:
            print('Task', key, 'commit', update['commit'], 'report', report, flush=True)
        print('Evidence removed' if args.remove else 'Evidence updated',flush=True)
        if not args.watch or args.remove:return 0
        first=False
        time.sleep(args.watch)
