"""Opt-in RelayComb reporter. Only the latest bounded snapshot is queued."""

import argparse
from bisect import bisect_right
import fcntl
import hashlib
from itertools import accumulate
from heapq import nsmallest
import json
from operator import itemgetter
import os
import pickle
import re
import sys
import time

import fs_harness
import monitor
from fs_sync import DEVICE, UploadSession, config_dir, exchange, load_config, task_id, write_config


RECENT_ROWS = 20
MAX_ROWS = 128
MAX_NODES = 128
MAX_EVENTS = 300
BACKFILL_BYTES = 8 * 1024
BACKFILL_EVENTS = 24
MAX_BYTES = 2 * 1024 * 1024
MAX_SEQ = (1 << 63) - 1
HEARTBEAT = 15
# Local-only counters. Integers under fixed names, never row or project values.
COVERAGE = ('eligible', 'selected', 'active', 'window', 'limit', 'budget', 'invalid')
STATES = {'运行中', '等待确认', '完成', '静默', '失败', '中断', '未知'}
CLI_ROLES = {prefix + key for key in monitor.CLI_NAMES for prefix in ('cli:', 'cli-linked:')}
CLI_STATES = {'已请求', '已返回', '失败', '中断'}
CLI_EVENTS = monitor.CLI_EVENTS
KINDS = {'等待确认', '已确认', '启动', '任务', '派工', '消息', '回传', '工具', '进展', '发送请求', '完成', '失败', '中断'}
TIMESTAMP = re.compile(r"[0-9]{4}-[0-9]{2}-[0-9]{2}[ Tt][0-9]{2}:[0-9]{2}:[0-9]{2}"
                       r"(?:[.][0-9]{1,12})?(?:[Zz]|[+-][0-9]{2}:?[0-9]{2})?")


def encoded(value):
    return json.dumps(value, ensure_ascii=False, separators=(',', ':'), allow_nan=False).encode()


def stamp(value):
    # Timestamps come from logs, so even these must not pass through arbitrary text.
    if isinstance(value, str) and TIMESTAMP.fullmatch(value):
        return value
    return ""


def content(value):
    return monitor.clip(str(value)).encode("utf-8", "replace").decode()


def project_paths(paths):
    if not isinstance(paths, list) or not paths or any(
            not isinstance(p, str) or not os.path.isabs(p) for p in paths):
        raise ValueError("Expected a nonempty list of absolute project paths")
    return {os.path.normpath(p) for p in paths}


# Emit only predefined terms. Even a short verbatim excerpt could leak a secret.
TOPICS = (
    ("移动端", r"iphone|ipad|ios\b|移动端|手机|平板"),
    ("桌面端", r"macos|swiftui|桌面|客户端"),
    ("网页", r"web\b|browser|浏览器|网页|前端"),
    ("界面", r"界面|配色|布局|样式|图标|layout|design|icon"),
    ("交互", r"动画|交互|动效|触控|回放|animation|motion|replay"),
    ("多 Agent 协作", r"agent|智能体|子任务|协作|派工"),
    ("调用追踪", r"调用链|调用追踪|跨工具|子会话|回传|call trac|handoff"),
    ("额度与成本", r"额度|配额|成本|用量|账单|预算|quota|budget|token (?:usage|cost)"),
    ("数据同步", r"同步|上报|共享|icloud|sync\b|reporter"),
    ("访问控制", r"权限|授权|登录|鉴权|认证|auth|login|permission"),
    ("网络连接", r"域名|网络|证书|隧道|dns\b|https|tunnel"),
    ("服务端", r"服务端|服务器|后端|server|backend|api\b"),
    ("数据存储", r"数据库|持久化|存储|sqlite|database|storage"),
    ("配置", r"配置|设置|config|setting"),
    ("性能", r"流畅|卡顿|性能|内存|缓存|performance|memory|cache"),
    ("兼容性", r"兼容|适配|compatib"),
    ("文档", r"文档|说明|readme|documentation"),
    ("测试", r"测试|验证|用例|回归|test|validation"),
    ("版本发布", r"发布|发版|上线|release|deploy"),
    ("代码质量", r"重构|审查|review|refactor"),
)
ACTIONS = (
    ("修复", r"修复|修正|解决|fix|correct"),
    ("排查", r"排查|调查|定位|diagnos|debug|investigat"),
    ("优化", r"优化|改进|提升|improv|optimi"),
    ("开发", r"实现|新增|支持|开发|implement|add\b"),
    ("更新", r"修改|变更|更新|调整|update|chang"),
    ("核验", r"验证|检查|核对|verify|check"),
    ("构建", r"构建|编译|build|compile"),
    ("部署", r"部署|deploy"),
)
TOPICS = [(label,re.compile(pattern,re.I)) for label,pattern in TOPICS]
ACTIONS = [(label,re.compile(pattern,re.I)) for label,pattern in ACTIONS]
EXCLUDE = re.compile(r"\x60[^\x60\n]*\x60|https?://\S+|(?:^|\s)[~/]\S+|"
                     r"^[ \t]*(?:[$>#]|sudo |git |npm |python[3]? |curl |ssh |docker ).*$",re.M)


def summary(text):
    # Report subject and intent only. Never infer success from keywords.
    if not isinstance(text,str) or not text:
        return ''
    clean = EXCLUDE.sub(' ',text[:1600].split(chr(96)*3,1)[0])
    def labels(vocabulary):
        found = [(match.start(),label) for label,pattern in vocabulary
                 if (match:=pattern.search(clean))]
        return [label for _,label in sorted(found)]
    topics = labels(TOPICS)[:2]
    actions = labels(ACTIONS)[:1]
    return ' · '.join(actions + (['、'.join(topics)] if topics else []))


def event_summary(kind, text):
    if kind == '工具':
        return '工具调用 · 已隐藏详情'
    if kind in ('派工','消息','回传','进展','任务'):
        # Claude's generated handoff labels contain 子任务, which would otherwise
        # turn a status with no dialogue into a “多 Agent 协作” summary.
        placeholder = ((kind == '派工' and text == '委派子任务') or
                       (kind == '回传' and text in ('子任务完成', '子任务失败', '子任务中断')))
        topic = '' if placeholder else summary(text)
        return '摘要 · ' + topic if topic else kind + ' · 已省略原文'
    return kind


class _Digest(str):
    """Trusted only in memory. A log string starting with 摘要 still needs filtering."""
    __slots__ = ()

    def __new__(cls, kind, text):
        return super().__new__(cls, event_summary(kind, text))


def default_title(row, uid):
    # Reproducible across retries, even when agents join the task later.
    runtime = 'Claude' if row['runtime'] == 'claude' else monitor.CLI_NAMES.get(row['runtime'],'Custom')
    start = stamp(row['start'])
    when = start[5:10] + ' ' + start[11:16] if start else '任务'
    return f'{runtime} · {when} · {uid[:6]}'


def task_snapshot(row, detail, include_content, budget, summaries=False, *, compact=False, summarize=event_summary, sizes=None):
    """Project an allowlist of fields. Labels do not depend on discovery order."""
    uid = task_id(row["id"])
    project = '项目 ' + task_id(row['cwd'])[:8] if row["cwd"] else '未标注项目'
    aliases = {'': '', '/root': '/root'}

    def alias(path):
        if path not in aliases:
            if not isinstance(path, str) or len(path) > 4096 or path.count('/') > 64:
                raise ValueError("Invalid agent path")
            parts = path.split('/')
            root = path.startswith('/root/')
            prefix = '/root' if root else ''
            names = []
            for part in (parts[2:] if root else parts):
                prefix += '/' + part
                names.append("agent-" + task_id(uid + prefix)[:12])
            aliases[path] = ('/root/' if root else '') + '/'.join(names)
        return aliases[path]

    # v3 counts every node in the graph, including invocations.
    out = dict(id=uid, runtime=row['runtime'], project=project, cwd=project,
               title=(content(row['title']).strip() if include_content else '') or default_title(row, uid),
               start=stamp(row['start']), last=stamp(row['last']),
               count=max(row['count'], len(detail['nodes'])), active=row['active'], truncated=False)
    if summaries:
        topic = summary(row['title'])
        if topic:
            out['title'] = '摘要 · ' + topic + ' · ' + uid[:6]
    nodes, events = [], []
    retained = {}
    data = dict(nodes=nodes, events=events)
    # Leave room for array separators, the detail key and the truncation label.
    left = budget - len(encoded(out)) - len(encoded(data)) - 128
    names = monitor.agent_names(detail['nodes'][:MAX_NODES])
    for node in detail['nodes'][:MAX_NODES]:
        if node['path'] != '/root' and not node['path'].startswith('/root/'):
            continue
        role = node.get('role')
        cli = isinstance(role, str) and role in CLI_ROLES and node['path'] != '/root'
        states = CLI_STATES if cli else STATES
        state = node['state'] if node['state'] in states else '未知'
        item = dict(path=alias(node['path']), nick=names[node['path']],
                    model='', state=state,
                    last=stamp(node['last']), start=stamp(node['start']), tools=node['tools'])
        # Only public, generic role names may cross the metadata-only boundary.
        if cli or role in ("worker", "explorer", "reviewer", "general-purpose", "default"):
            item["role"] = role
        if cli and 'trace' in node and fs_harness.valid_trace(node):
            item['trace'] = node['trace']
        cost = len(encoded(item)) + 1
        left -= cost
        if left < 0:
            break
        if sizes is not None:
            sizes[0].append(cost)
        nodes.append(item)
        retained[node['path']] = item
    if not nodes:
        return None

    # Keep the latest proven cross-tool calls visible even in very chatty tasks.
    window = monitor.event_window(detail['events'], BACKFILL_EVENTS if compact else MAX_EVENTS,
                                  8 if compact else 48)
    for event in reversed(window):
        kind = event['kind']
        src, dst = event['src'], event['dst']
        if kind in CLI_EVENTS:
            # Both directions must refer to the same retained parent and
            # invocation. Never relay free text from an invocation or result,
            # even when full transcript content is explicitly enabled.
            caller, tool = (src, dst) if kind == '调用' else (dst, src)
            target = retained.get(tool)
            if (caller not in retained or not target or target.get('role') not in CLI_ROLES
                    or tool.rpartition('/')[0] != caller):
                continue
            text = target['nick']
        else:
            kind = kind if kind in KINDS else '未知'
            raw = event['text']
            if summaries:
                text = str(raw) if type(raw) is _Digest else summarize(kind, raw)
            else:
                text = content(raw) if include_content else '正文未同步'
        item = dict(time=stamp(event['time']), kind=kind, src=alias(src), dst=alias(dst), text=text)
        for key in ('context', 'limit'):
            if type(event.get(key)) is int and 0 <= event[key] <= MAX_SEQ:
                item[key] = event[key]
        cost = len(encoded(item)) + 1
        left -= cost
        if left < 0:
            break
        if sizes is not None:
            sizes[1].append(cost)
        events.append(item)
    events.reverse()
    if len(nodes) < out['count'] or len(events) < len(detail['events']):
        out['truncated'] = True
        out['title'] += ' · 节选'
    return out, data


def choose(rows, include_content):
    """Return row indices and the position where compact backfill begins."""
    if include_content:
        recent = list(range(min(len(rows), RECENT_ROWS)))
        return recent, len(recent)
    # Store rows are newest first. Bound auxiliary storage even for large histories.
    chosen = {}
    for i, row in enumerate(rows):
        if row['active']:
            chosen[i] = None
            if len(chosen) == MAX_ROWS:
                return list(chosen), MAX_ROWS
    seen = set()
    for i, row in enumerate(rows):
        group = row['runtime'], row['cwd']
        if group not in seen:
            seen.add(group)
            chosen[i] = None
            if len(chosen) == MAX_ROWS:
                return list(chosen), MAX_ROWS
    preferred = len(chosen)
    for i in range(min(len(rows), MAX_ROWS)):
        chosen[i] = None
        if len(chosen) == MAX_ROWS:
            break
    return list(chosen), preferred


CACHE_BYTES = 4 * MAX_BYTES
UNBOUNDED = 1 << 62
SUFFIX = ' · 节选'
EMPTY = len(encoded(dict(nodes=[], events=[])))
EVENT_FIELDS = itemgetter('time', 'kind', 'src', 'dst', 'text')


class ProjectionCache:
    """Reuse sanitized projections between scans of one Reporter. Memory only.

    An entry is the complete metadata or summary projection of one task plus
    the encoded size of each item, so any byte budget is answered by the same
    prefix rule as task_snapshot. Keys are keyed digests of every input the
    projection reads. Raw rows, paths and text are hashed and then dropped.
    Full content is never offered to this cache. Selection, scope, modes and
    budgets are decided afresh on every scan and are never stored.
    """

    def __init__(self, rows=MAX_ROWS, size=CACHE_BYTES):
        self.rows, self.size = rows, size
        self.salt = os.urandom(32)
        self.items, self.used, self.bytes = {}, {}, 0

    def begin(self):
        self.used, self.bytes = {}, 0

    def commit(self):
        # Only projections selected by the latest scan survive it.
        self.items, self.used = self.used, {}

    def stamp(self, row, detail, summaries, compact):
        """Digest of the current row and expanded detail, or None if unhashable."""
        try:
            nodes, events = detail['nodes'], detail['events']
            if type(nodes) is not list or type(events) is not list:
                return None
            # The projection reads the history only through its length and this window.
            window = monitor.event_window(events, BACKFILL_EVENTS if compact else MAX_EVENTS,
                                          8 if compact else 48)
            # Compact backfill differs only by its window, which is hashed below.
            head = (summaries, row['id'], row['cwd'], row['runtime'], row['title'],
                    row['start'], row['last'], row['count'], row['active'], len(nodes), len(events))
            # Every node field, because public names are derived outside this module.
            graph = [tuple(node.items()) for node in nodes[:MAX_NODES]]
            # Exactly the event fields task_snapshot reads. Keep the two in step.
            trail = list(map(EVENT_FIELDS, window))
            gauges = [(e.get('context'), e.get('limit')) for e in window]
            # A pickle records value and exact type, so equal bytes mean equal inputs.
            # Its output is hashed at once and never kept or loaded.
            text = pickle.dumps((head, graph, trail, gauges), 4)
        except Exception:
            # Anything that cannot be stamped is projected afresh on every scan.
            return None
        return hashlib.blake2b(text, digest_size=24, key=self.salt).digest()

    def build(self, row, detail, summaries, compact, summarize):
        # One unbounded projection answers every later budget for the same inputs.
        sizes = ([], [])
        task = task_snapshot(row, detail, False, UNBOUNDED, summaries, compact=compact,
                             summarize=summarize, sizes=sizes)
        if task is None:
            return None, [], [], [], [], 0, 0
        entry, data = task
        head = dict(entry)
        if head['truncated']:
            head.update(truncated=False, title=head['title'][:-len(SUFFIX)])
        nodes, events = data['nodes'], data['events']
        ncum, ecum = (list(accumulate(costs)) for costs in sizes)
        return head, nodes, events, ncum, ecum, len(detail['events']), len(encoded(head))

    def project(self, row, detail, budget, summaries, compact, summarize):
        """Return (task, malformed, encoded size), or None to project without reuse."""
        key = self.stamp(row, detail, summaries, compact)
        if key is None:
            return None
        item = self.used.get(key)
        if item is None:
            item = self.items.get(key)
            if item is None:
                try:
                    item = self.build(row, detail, summaries, compact, summarize)
                except (ValueError, KeyError, TypeError, AttributeError):
                    # A defect beyond the byte budget may be unreachable. Let the
                    # bounded projection decide, now and on later scans.
                    item = False
            cost = 0
            if item is not False:
                cost = item[6] + (item[3][-1] if item[3] else 0) + (item[4][-1] if item[4] else 0)
            if len(self.used) < self.rows and self.bytes + cost <= self.size:
                self.used[key] = item
                self.bytes += cost
        if item is False:
            return None
        head, nodes, events, ncum, ecum, history, width = item
        if head is None:
            return None, True, 0
        left = budget - width - EMPTY - 128
        keep = bisect_right(ncum, left)
        if not keep:
            return None, False, 0
        tail = bisect_right(ecum, left - ncum[-1]) if keep == len(nodes) else 0
        entry = dict(head)
        if keep < head['count'] or tail < history:
            entry.update(truncated=True, title=head['title'] + SUFFIX)
        # Copies keep later edits of a packet, such as ops, out of the cache.
        data = dict(nodes=[dict(node) for node in nodes[:keep]],
                    events=[dict(event) for event in events[len(events) - tail:]])
        size = len(encoded(entry)) + EMPTY + ncum[keep - 1] - 1 + (ecum[tail - 1] - 1 if tail else 0)
        return (entry, data), False, size


def snapshot(store, device, projects, include_content, summaries=False, *, coverage=None, cache=None):
    """Return (packet, omitted). A coverage dict, if given, receives local counters."""
    if include_content:
        cache = None
    if cache is not None:
        cache.begin()
    result = dict(device=device, rows=[], details={})
    left = MAX_BYTES - 256
    rows = [r for r in store.rows if projects is None or os.path.normpath(r["cwd"]) in projects]
    order, preferred = choose(rows, include_content)
    excluded = len(rows) - len(order)
    window, limit = (excluded, 0) if include_content else (0, excluded)
    # Short repeated labels are common. This cache never outlives the projection.
    labels = {}

    def summarize(kind, raw):
        if type(raw) is not str or len(raw) > 256:
            return event_summary(kind, raw)
        key = (kind, raw)
        if key in labels:
            return labels[key]
        text = event_summary(kind, raw)
        if len(labels) < 256:
            labels[key] = text
        return text

    budget = invalid = 0
    kept = []
    for position, index in enumerate(order):
        if left < 2048:
            budget += len(order) - position
            break
        row = rows[index]
        # Reserve room for later rows, but never starve an earlier, higher
        # priority row of its own share once the reserve cannot be met.
        reserve = 0 if include_content else 4096 * (len(order)-position-1)
        try:
            detail = store.detail(row["id"], summarize=_Digest) if summaries else store.detail(row["id"])
            compact = position >= preferred and index >= RECENT_ROWS
            cap = BACKFILL_BYTES if compact else 384 * 1024
            share = min(cap, left, max(left - reserve, 4096))
            reused = None if cache is None else cache.project(row, detail, share, summaries,
                                                              compact, summarize)
            if reused is None:
                size = None
                task = task_snapshot(row, detail, include_content, share, summaries,
                                     compact=compact, summarize=summarize)
                # No retained node means either nothing fit or nothing was reportable.
                malformed = task is None and not any(
                    n['path'] == '/root' or n['path'].startswith('/root/')
                    for n in detail['nodes'][:MAX_NODES])
            else:
                task, malformed, size = reused
        except (ValueError, KeyError, TypeError, AttributeError):
            # A malformed task should not prevent others from reporting.
            invalid += 1
            continue
        if task is None:
            if malformed:
                invalid += 1
            else:
                budget += 1
            continue
        entry, data = task
        if entry['id'] in result['details']:
            # A repeated identifier would make the whole packet unacceptable.
            invalid += 1
            continue
        kept.append((index, entry))
        result['details'][entry['id']] = data
        if size is None:
            size = len(encoded(entry)) + len(encoded(data))
        left -= size + len(entry['id']) + 8
    # Output order never depends on selection priority.
    kept.sort(key=lambda item: item[0])
    result['rows'] = [entry for _, entry in kept]
    result['rows'].sort(key=lambda r:r['last'],reverse=True)
    if cache is not None:
        cache.commit()
    if coverage is not None:
        coverage.clear()
        coverage.update(eligible=len(rows), selected=len(kept),
                        active=sum(bool(entry['active']) for _, entry in kept),
                        window=window, limit=limit, budget=budget, invalid=invalid)
    return result, window + limit + budget + invalid


def legacy_snapshot(snapshot):
    """Drop unsupported fields without combining accounts or counting incomplete prices as final."""
    payload=dict(snapshot,details={uid:dict(d,nodes=[
        {k:v for k,v in n.items() if k!='trace'} for n in d['nodes']])
        for uid,d in snapshot['details'].items()})
    if 'usage' in payload:
        payload['usage']=[u for u in snapshot['usage'] if 'slot' not in u]
    payload['rows']=[]
    for row in snapshot['rows']:
        item=dict(row)
        ops=dict(item.pop('ops',{}))
        if ops.pop('partialCost',False):
            for k in ('currency','cost','agents'):ops.pop(k,None)
        ops.pop('providers',None)
        ops.pop('automation',None)
        if ops:item['ops']=ops
        payload['rows'].append(item)
    return payload


class Reporter:
    def __init__(self, config, include_content=False, projects=None, summaries=False):
        self.config = UploadSession(config)
        device = config['device']
        if not isinstance(device, str) or not DEVICE.fullmatch(device):
            raise ValueError("Invalid device")
        if type(config.get("include_content", False)) is not bool:
            raise ValueError("include_content must be boolean")
        self.include_content = include_content or config.get("include_content", False)
        if type(config.get('summaries',False)) is not bool:
            raise ValueError('summaries must be boolean')
        self.summaries = summaries or config.get('summaries',False)
        if self.summaries and self.include_content:
            raise ValueError('Summary mode cannot include full content')
        self.projects = project_paths(config['projects']) if 'projects' in config else None
        if projects is not None:
            requested = project_paths(projects)
            self.projects = requested if self.projects is None else requested & self.projects
            if not self.projects:
                raise ValueError("Requested projects outside configured scope")
        self.path = config_dir() / "reporter-state.json"
        self.state = dict(device=device, seq=0, last_success=None, pending=None, omitted=0,
                          coverage=dict.fromkeys(COVERAGE, 0))
        if self.path.exists():
            if self.path.stat().st_size > 4 * MAX_BYTES:
                raise ValueError("Oversized reporter state")
            old = json.loads(self.path.read_bytes())
            if old['device'] == device:
                if type(old['seq']) is not int or not 1 <= old['seq'] <= MAX_SEQ:
                    raise ValueError("Invalid sequence")
                self.state = old
        extras=config.get("harnesses") is True
        agy=config.get("antigravity",False)
        if type(agy) is not bool or agy and (extras or self.include_content):
            raise ValueError("Antigravity-only collection requires metadata or summaries and no other extras")
        self.store = monitor.Store(harnesses=extras,antigravity=agy)
        self.current = None
        # Full content is never cached. Policy and budgets are applied on every scan.
        self.projections = None if self.include_content else ProjectionCache()
        self.revision = None
        self.evidence = {}
        self.share_usage = config.get("share_usage") is True
        self.usage = []
        self.next_usage = 0
        self.retry_at = self.heartbeat_at = 0
        self.legacy_until = 0
        self.backoff = 1

    def reserve(self, after):
        if type(after) is not int or not 0 <= after < MAX_SEQ:
            raise ValueError("Invalid sequence")
        seq = after + 1
        self.state.update(seq=seq, pending=dict(self.current, seq=seq))
        write_config('reporter-state', self.state)

    def send(self, now):
        stripped=now < self.legacy_until
        rebased=False
        for _ in range(3):
            # Reconfiguration must not keep a running process on an old policy.
            if load_config('reporter') != self.config:
                raise ValueError("Reporter configuration changed. Restart the reporter.")
            try:
                payload=self.state['pending']
                if stripped:
                    # A pre-diagnostic server rejects unknown node fields. Retry
                    # without optional codes, preserving all scope and privacy settings.
                    payload=legacy_snapshot(payload)
                status, body, _etag = exchange(self.config, payload)
            except (OSError, ValueError):
                break
            if status==400 and not stripped and legacy_snapshot(payload)!=payload:
                stripped=True
                continue
            if not isinstance(body, dict) or type(body.get('seq')) is not int:
                break
            if status == 409 and not rebased and self.state['seq'] <= body['seq'] < MAX_SEQ:
                rebased=True
                self.reserve(body['seq'])
                continue
            if status == 200 and body['seq'] == self.state['seq']:
                if stripped and now >= self.legacy_until:
                    self.legacy_until=now+300
                self.state.update(pending=None, last_success=int(time.time()))
                if self.config.last_transfer is not None:
                    self.state['transfer'] = self.config.last_transfer
                write_config('reporter-state', self.state)
                self.heartbeat_at = now + HEARTBEAT
                self.backoff = 1
                return True
            break
        self.retry_at = now + self.backoff
        self.backoff = min(30, self.backoff * 2)
        return False

    def tick(self, now):
        self.store.scan()
        refresh = self.share_usage and now>=self.next_usage
        if refresh:
            import fs_usage
            # Imported balances have no project attribution. Suppress them
            # altogether for a scoped reporter, including live API lookups.
            samples=(log.usage for log in self.store.files.values() if log.usage and
                     (self.projects is None or os.path.normpath(log.cwd) in self.projects))
            self.usage=fs_usage.read(config_dir(),samples,runtime=monitor.RUNTIME,
                                     accounts=self.projects is None)['items'][:64]
            self.next_usage=now+60
        evidence={}
        if self.config.get('share_operations') is True:
            import fs_ops
            evidence=fs_ops.records()
        if refresh or self.store.rev != self.revision or evidence!=self.evidence:
            self.evidence=evidence
            cover = {}
            latest, omitted = snapshot(self.store, self.config['device'], self.projects,
                                       self.include_content, self.summaries, coverage=cover,
                                       cache=self.projections)
            if self.usage and len(encoded(latest))+len(encoded(self.usage))+64<MAX_BYTES:
                latest['usage']=self.usage
            if self.config.get('share_operations') is True:
                left=MAX_BYTES-len(encoded(latest))-256
                source={task_id(row['id']):row for row in self.store.rows}
                for row in latest['rows']:
                    local=source.get(row['id'])
                    if not local:continue
                    ops=fs_ops.with_costs(local,self.store.groups[local['id']],evidence.get(row['id'],{}))
                    if not ops:continue
                    if self.projects is not None:
                        ops={k:v for k,v in ops.items() if k!='resources'}
                    if ops and len(encoded(ops))+12<=left:
                        row['ops']=ops
                        left-=len(encoded(ops))+12
            # Counters stay in local state. They are never part of an upload.
            unsaved = self.state.get('omitted') != omitted or self.state.get('coverage') != cover
            self.state.update(omitted=omitted, coverage=cover)
            if latest != self.current:
                self.current = latest
                # Always rebuild from the current privacy scope before retrying.
                # A different snapshot supersedes the old one, even on restart.
                candidate = dict(latest, seq=self.state['seq'])
                if candidate == self.state['pending']:
                    self.state['pending'] = candidate
                else:
                    self.reserve(self.state['seq'])
                    unsaved = False
            if unsaved:
                # Same packet, different coverage: record it without a new sequence.
                write_config('reporter-state', self.state)
            self.revision = self.store.rev
        if not self.state['pending'] and now >= self.heartbeat_at:
            self.reserve(self.state['seq'])
        if self.state['pending'] and now >= self.retry_at:
            return self.send(now)
        return None


def index_page(reporter, limit, cursor=None):
    """Inspect the local selection window without opening details or sending data."""
    import fs_history
    if not 1 <= limit <= fs_history.PAGE_LIMIT:
        raise ValueError("Invalid index page size")
    after = fs_history.decode_cursor(cursor) if cursor is not None else None
    reporter.store.scan()
    rows = [r for r in reporter.store.rows if reporter.projects is None
            or os.path.normpath(r["cwd"]) in reporter.projects]
    chosen = set(choose(rows, reporter.include_content)[0])

    def candidates():
        for i, row in enumerate(rows):
            if i in chosen:
                continue
            last = monitor.instant(stamp(row['last']))
            seconds = min(253402300799, max(1, int(last or 0)))
            uid = task_id(row['id'])
            if not after or (-seconds, uid) > (-after[0], after[1]):
                yield -seconds, uid, i

    page = nsmallest(limit + 1, candidates())
    next_cursor = None
    if len(page) > limit:
        page.pop()
        next_cursor = fs_history.encode_cursor(-page[-1][0], page[-1][1])
    items = []
    for _, uid, i in page:
        r = rows[i]
        items.append(dict(id=uid, runtime=r['runtime'] if r['runtime'] in fs_harness.NAMES else 'custom',
                          project=task_id(r['cwd'])[:8], active=r.get('active') is True,
                          last=stamp(r['last'])))
    return dict(eligible=len(rows), outsideWindow=len(rows)-len(chosen),
                items=items, nextCursor=next_cursor)


def main(argv):
    parser = argparse.ArgumentParser(prog="relaycomb report")
    parser.add_argument('--once', action='store_true', help="send one snapshot and exit")
    parser.add_argument('--index', action='store_true',
                        help="list local tasks outside the selection window, no upload or state changes")
    parser.add_argument('--limit', type=int, choices=range(1, 51), metavar='1..50')
    parser.add_argument('--cursor', help="continue a local --index query")
    parser.add_argument('--project', action='append', help="exact absolute working directory (repeatable)")
    content_mode = parser.add_mutually_exclusive_group()
    content_mode.add_argument('--summaries',action='store_true',help='send only local topic and action labels')
    content_mode.add_argument('--include-content', action='store_true',
                        help="also send titles and event text, which may contain private information")
    args = parser.parse_args(argv)
    if args.index and (args.once or args.summaries or args.include_content):
        parser.error("--index uses only the configured mode and cannot send snapshots")
    if not args.index and (args.limit is not None or args.cursor is not None):
        parser.error("--limit and --cursor require --index")
    try:
        config = load_config("reporter")
        if args.index:
            print(json.dumps(index_page(Reporter(config, projects=args.project), args.limit or 50, args.cursor)))
            return 0
        fd = os.open(config_dir() / "reporter.lock", os.O_CREAT | os.O_WRONLY | os.O_NOFOLLOW, 0o600)
        with os.fdopen(fd, 'w') as lock:
            try:
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                print("A reporter is already running.", file=sys.stderr)
                return 2
            reporter = Reporter(config, args.include_content, args.project, args.summaries)
            previous = None
            while True:
                result = reporter.tick(time.monotonic())
                if result is not None and result != previous:
                    message = "Snapshot accepted." if result else "Upload failed. Latest snapshot queued."
                    print(message, file=sys.stderr, flush=True)
                    previous = result
                if args.once:
                    return 0 if result else 1
                time.sleep(1)
    except KeyboardInterrupt:
        return 0
    except (OSError, ValueError, KeyError, TypeError, AttributeError):
        print("Cannot report. Check reporter.json, log data and local state permissions. Restart after changes.", file=sys.stderr)
        return 2
