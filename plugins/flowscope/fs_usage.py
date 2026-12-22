"""Local usage only. No I/O on import, account discovery or credential lookup.

The loopback viewer and explicitly opted-in reporter call read().
Both require separate opt-in for a DeepSeek API request.
"""
from datetime import datetime, timezone
import http.client
import json
import os
import re
import stat
import threading
import time


PROVIDERS = ('codex', 'claude', 'dsh', 'antigravity', 'gemini', 'opencode', 'cursor',
             'copilot', 'kimi', 'qwen', 'pi', 'aider', 'cline', 'goose', 'amp', 'droid',
             'hermes', 'openclaw', 'windsurf', 'custom')
_WINDOWS = ('主要额度', '次要额度', '第三额度')
_PERIODS = {60:'1 小时', 180:'3 小时', 300:'5 小时', 1440:'24 小时', 10080:'7 天', 43200:'30 天'}
_LABELS = (*_WINDOWS, *_PERIODS.values(), '剩余额度', '余额', '会话', '每日', '每周', '每月')
_MAX_FILE = 1024 * 1024


def _number(n, maximum):
    # Excludes bool, NaN, infinities, negative values and numeric strings.
    return type(n) in (float, int) and 0 <= n <= maximum


def _seconds(value):
    if isinstance(value, str) and len(value) <= 64:
        try:
            stamp = datetime.fromisoformat(value.replace('Z', '+00:00'))
            value = (stamp if stamp.tzinfo else stamp.replace(tzinfo=timezone.utc)).timestamp()
        except (ValueError, OverflowError, OSError):
            return None
    if _number(value, 253402300799) and value >= 1:
        return int(value)
    return None


def _item(provider, unit, n, at, reset, label, source):
    if provider not in PROVIDERS or unit not in ('%', 'USD', 'CNY'):
        return None
    if not _number(n, 100 if unit == '%' else 10**12):
        return None
    at = _seconds(at)
    if not at:
        return None
    if label not in _LABELS:
        label = '剩余额度' if unit == '%' else '余额'
    item = dict(provider=provider, unit=unit, remaining=n, asOf=at, label=label, source=source)
    if reset is not None:
        reset = _seconds(reset)
        if not reset or reset <= at:
            return None
        item['resetAt'] = reset
    return item


def _windows(provider, data, stamp, *, codex=False):
    if not isinstance(data, dict):
        return ()
    keys = ('used_percent', 'window_minutes', 'resets_at') if codex else ('usedPercent', 'windowMinutes', 'resetsAt')
    items = []
    for key, fallback in zip(('primary', 'secondary', 'tertiary'), _WINDOWS):
        window = data.get(key)
        if not isinstance(window, dict):
            continue
        used = window.get(keys[0])
        if not _number(used, 100):
            continue
        minutes = window.get(keys[1])
        label = _PERIODS.get(minutes, fallback) if _number(minutes, 525600) else fallback
        item = _item(provider, '%', round(100 - used, 6), stamp, window.get(keys[2]), label,
                     'Codex 日志' if codex else 'CodexBar')
        if item:
            items.append(item)
    return tuple(items)


def codex_snapshot(limits, stamp):
    """Project rate_limits once at ingestion, without retaining the token event."""
    if not isinstance(limits, dict) or limits.get('limit_id') not in (None, 'codex'):
        return ()
    return _windows('codex', limits, stamp, codex=True)


def _load(path):
    # Refuse symlinks and pipes. No command, account file or path supplied
    # inside usage.json is ever interpreted.
    try:
        fd = os.open(path, os.O_RDONLY | getattr(os, 'O_NOFOLLOW', 0) | getattr(os, 'O_NONBLOCK', 0))
        try:
            info = os.fstat(fd)
            if not stat.S_ISREG(info.st_mode) or info.st_size > _MAX_FILE:
                return {}, None
            data = os.read(fd, _MAX_FILE + 1)
            if len(data) == info.st_size:
                return json.loads(data), int(info.st_mtime)
        finally:
            os.close(fd)
    except (OSError, ValueError, RecursionError, OverflowError):
        pass
    return {}, None


def _query_balance(key):
    # https://api-docs.deepseek.com/api/get-user-balance/
    # Fixed HTTPS destination. http.client never follows redirects.
    conn = http.client.HTTPSConnection('api.deepseek.com', timeout=3)
    try:
        conn.request('GET', '/user/balance', headers={'Authorization':'Bearer ' + key, 'Accept':'application/json'})
        response = conn.getresponse()
        if response.status in (401, 403):
            raise PermissionError()
        if response.status != 200:
            raise ValueError()
        raw = response.read(65537)
        if len(raw) > 65536:
            raise ValueError()
    finally:
        conn.close()
    data = json.loads(raw)
    if not isinstance(data, dict) or not isinstance(data.get('balance_infos'), list):
        raise ValueError()
    items = []
    at = int(time.time())
    for balance in data['balance_infos'][:8]:
        if not isinstance(balance, dict) or balance.get('currency') not in ('CNY', 'USD'):
            continue
        amount = balance.get('total_balance')
        if isinstance(amount, str) and re.fullmatch(r'[0-9]{1,13}(?:\.[0-9]{1,16})?', amount):
            amount = float(amount)
        item = _item('dsh', balance['currency'], amount, at, None, '余额', 'DeepSeek API')
        if item:
            items.append(item)
    if not items:
        raise ValueError()
    return items


# One process-local account cache. Never retain keys, responses or errors.
_lock = threading.Lock()
_cache = {}


def _balance(config_dir, enabled):
    if enabled is not True:
        return ()
    key = os.environ.get('FLOWSCOPE_DEEPSEEK_API_KEY', '')
    if not re.fullmatch(r'[A-Za-z0-9_.-]{1,512}', key):
        return ()
    identity = hash((str(config_dir), key))
    with _lock:
        if identity != _cache.get('identity'):
            _cache.clear()
            _cache.update(identity=identity, items=[], due=0, delay=60)
        if time.monotonic() >= _cache['due']:
            try:
                items = _query_balance(key)
            except (OSError, ValueError, http.client.HTTPException, RecursionError, OverflowError) as error:
                if isinstance(error, PermissionError):
                    _cache['items'] = []
                delay = _cache['delay']
                _cache.update(delay=min(delay * 2, 900), due=time.monotonic() + delay)
            else:
                _cache.update(items=items, delay=60, due=time.monotonic() + 300)
        # Preserve the original timestamp during transient errors.
        return [item.copy() for item in _cache['items'] if time.time() - item['asOf'] < 900]


def read(config_dir, snapshots, *, runtime='all', accounts=True):
    """Keep explicit numbered slots separate. Never infer identities from account data."""
    latest = {}
    now = int(time.time())

    def offer(items, slot=None):
        if slot is not None and (type(slot) is not int or not 1<=slot<=32):
            return
        for item in items:
            if not item or item['asOf'] > now + 300:
                continue
            provider = item['provider']
            if runtime not in ('all',provider):continue
            if slot is not None:item['slot']=slot
            key=provider,slot or 0
            group = latest.get(key)
            if not group or group[0]['asOf'] < item['asOf']:
                latest[key] = [item]
            elif group[0]['asOf'] == item['asOf'] and group[0]['source'] == item['source']:
                if not any((r['label'],r['unit']) == (item['label'],item['unit']) for r in group):
                    group.append(item)

    for sample in snapshots or ():
        if not isinstance(sample, (tuple, list)):
            continue
        # Even re-serialized snapshots can only supply our fixed output fields.
        offer(_item('codex', '%', w.get('remaining'), w.get('asOf'), w.get('resetAt'),
                    w.get('label'), 'Codex 日志') for w in sample[:3]
              if isinstance(w, dict) and w.get('provider') == 'codex' and w.get('unit') == '%')

    data, mtime = _load(config_dir / 'usage.json') if accounts else (None,None)
    if isinstance(data, list):
        data = {'codexbar':data}
    if isinstance(data, dict):
        # CodexBar CLI usage --format json exports an array of provider records.
        imports = data.get('codexbar')
        if isinstance(imports, list):
            for entry in imports[:128]:
                if not isinstance(entry, dict) or entry.get('error'):
                    continue
                usage = entry.get('usage')
                if isinstance(usage, dict):
                    stamp = usage.get('updatedAt', entry.get('updatedAt', mtime))
                    offer(_windows(entry.get('provider'), usage, stamp),entry.get('slot'))
        manual = data.get('items')
        if isinstance(manual, list):
            for r in manual[:128]:
                if isinstance(r,dict):
                    offer([_item(r.get('provider'), r.get('unit'), r.get('remaining'),
                          r.get('asOf', mtime), r.get('resetAt'), r.get('label'), '手动')],r.get('slot'))
        if runtime in ('all','dsh'):
            offer(_balance(config_dir, data.get('deepseekBalance')))
    return {'items':[r for key in sorted(latest,key=lambda pair:(PROVIDERS.index(pair[0]),pair[1]))
                     for r in latest[key]
                     if r.get('resetAt', now + 1) > now]}
