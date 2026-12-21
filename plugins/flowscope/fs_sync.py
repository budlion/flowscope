"""FlowScope sync client. No I/O on import. A local viewer needs no credentials."""
import hashlib
import http.client
import json
import os
import re
import tempfile
import threading
import time
from pathlib import Path
from urllib.parse import urlsplit

DEVICE = re.compile(r'[A-Za-z0-9_-]{1,64}')
MAX_RESPONSE = 18 * 1024 * 1024
MODES = ('local', 'server', 'hybrid','ssh')


def config_dir():
    return Path(os.environ.get('FLOWSCOPE_CONFIG_DIR') or Path.home()/'.config/flowscope')


def task_id(uid):
    return hashlib.sha256(uid.encode('utf-8')).hexdigest()[:32]


def write_config(name, value):
    root = config_dir()
    root.mkdir(mode=0o700, parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile('w', dir=root, delete=False) as f:
        tmp = Path(f.name)
        try:
            json.dump(value, f, ensure_ascii=False)
            f.flush()
            os.fsync(f.fileno())
            os.replace(tmp, root / (name + '.json'))
        finally:
            tmp.unlink(missing_ok=True)


def validate(name, cfg):
    if not isinstance(cfg, dict):
        raise ValueError('Expected a configuration object')
    if name == 'client':
        if cfg.get('mode') not in MODES or not DEVICE.fullmatch(cfg.get('this_device') or 'unset'):
            raise ValueError('Invalid client mode or device')
        return cfg
    token = cfg.get('token')
    if not isinstance(token, str) or not re.fullmatch(r'[!-~]{32,512}', token):
        raise ValueError('Invalid credential')
    if name == 'reporter' and not DEVICE.fullmatch(str(cfg.get('device') or '')):
        raise ValueError('Invalid device')
    url = cfg.get('url', '')
    if not isinstance(url, str) or not url.isascii() or any(ord(c) < 33 for c in url):
        raise ValueError('Invalid server URL')
    u = urlsplit(url)
    if (not u.hostname or u.username is not None or u.path not in ('','/') or u.query or
            u.fragment or u.port == 0 or
            not (u.scheme == 'https' or (u.scheme == 'http' and u.hostname in ('127.0.0.1','::1')))):
        raise ValueError('Use an HTTPS origin or HTTP on a loopback IP')
    cfg['url'] = url.rstrip('/')
    return cfg


def load_config(name):
    return validate(name, json.loads((config_dir()/(name+'.json')).read_bytes()))


def exchange(config, payload=None, etag=''):
    """No redirects or proxy environment. Never give a renderer credentials."""
    u = urlsplit(validate('reporter' if payload is not None else 'reader', config)['url'])
    typ = http.client.HTTPSConnection if u.scheme == 'https' else http.client.HTTPConnection
    conn = typ(u.hostname, u.port, timeout=5)
    headers = {'Authorization': 'Bearer '+config['token'], 'Accept': 'application/json'}
    body = None
    if payload is not None:
        body = json.dumps(payload, ensure_ascii=False, separators=(',', ':'), allow_nan=False).encode()
        if len(body) > 2*1024*1024:
            raise ValueError('Snapshot too large')
        headers['Content-Type'] = 'application/json'
    elif etag:
        headers['If-None-Match'] = etag
    try:
        conn.request('POST' if body else 'GET', '/v1/snapshots', body, headers)
        response = conn.getresponse()
        status = response.status
        raw = response.read(MAX_RESPONSE+1)
        if len(raw) > MAX_RESPONSE:
            raise ValueError('Response limit exceeded')
        data = json.loads(raw) if raw and status in (200,409) else {}
        if not isinstance(data, dict):
            raise ValueError('Invalid snapshot')
        return status, data, response.getheader('ETag', '')
    except (http.client.HTTPException, RecursionError) as err:
        raise OSError('Sync transport error') from err
    finally:
        conn.close()


def decode(body, runtime):
    devices = body['devices']
    if not isinstance(devices, list) or len(devices) > 8:
        raise ValueError('Unexpected devices')
    result = {}
    for dev in devices:
        key = dev['device']
        if not DEVICE.fullmatch(key) or key in result or not isinstance(dev['label'], str):
            raise ValueError('Invalid device')
        rows = []
        details = {}
        for r in dev['rows']:
            uid = r['id']
            if not re.fullmatch('[a-zA-Z0-9_.-]{1,256}', uid) or uid in details:
                raise ValueError('Invalid task')
            if runtime != 'all' and r['runtime'] != runtime:
                continue
            detail = dev['details'][uid]
            if (not all(isinstance(r[k], str) for k in ('runtime','project','title','cwd','start','last'))
                or not isinstance(r['count'], int) or not isinstance(r['active'], bool)
                or not isinstance(detail['nodes'], list) or not isinstance(detail['events'], list)
                or any(not all(isinstance(n[k], str) for k in ('path','state','last','start','nick','model'))
                       for n in detail['nodes'])
                or any(not all(isinstance(e[k], str) for k in ('time','kind','src','dst','text'))
                       for e in detail['events'])):
                raise ValueError('Invalid task data')
            rows.append(r)
            details[uid] = detail
        result[key] = (dev['label'], float(dev['seen']), int(dev['seq']), rows, details)
    return result


class ClientStore:
    """Only the network worker performs HTTP. Collection and UI use the last complete result."""
    def __init__(self, local, runtime, settings):
        self.local, self.runtime = local, runtime
        self.mode, self.home = settings['mode'], settings.get('this_device','')
        self.remote = {}
        self.rows = []
        self._signature = None
        self.rev = 0
        self._etag = ''
        self._incoming = ('连接中', {})
        self._stop = threading.Event()
        self._first = threading.Event()
        self._worker = None
        try:
            self.reader = load_config('reader')
            if not self.home:
                try:
                    writer = load_config('reporter')
                    if writer['url'] == self.reader['url']:
                        self.home = writer['device']
                except (OSError, ValueError):
                    pass
        except (OSError, ValueError):
            self.reader = None
            self._incoming = ('缺少有效的查看配置', {})
            self._first.set()

    def start(self):
        if self.reader and not self._worker:
            self._worker = threading.Thread(target=self._watch, daemon=True)
            self._worker.start()
        return self

    def close(self):
        self._stop.set()

    def _watch(self):
        while not self._stop.is_set():
            self.pull()
            self._first.set()
            self._stop.wait(1.15 if self._incoming[0] == '已同步' else 4)

    def pull(self):
        try:
            status, data, tag = exchange(self.reader, etag=self._etag)
            if status == 200:
                devices = decode(data, self.runtime)
                self._etag = tag
            elif status == 304 and self._etag:
                devices = self._incoming[1]
            elif status in (401,403):
                self._etag = ''
                self._incoming = ('查看权限失效', {})
                return
            else:
                raise ValueError('Sync unavailable')
            self._incoming = ('已同步', devices)
        except (OSError, ValueError, TypeError, KeyError, AttributeError, OverflowError):
            self._incoming = ('连接中断', self._incoming[1])

    def scan(self):
        rows = []
        if self.local:
            self.local.scan()
        state, devices = self._incoming
        now = time.time()
        signature = (self.local.rev if self.local else 0, state, tuple(
            (key, label, seq, seen, now-seen > 48) for key,(label,seen,seq,_,_) in devices.items()))
        if self._signature == signature:
            return
        local_ids = set()
        if self.local:
            for row in self.local.rows:
                local_ids.add(task_id(row['id']))
                rows.append(dict(row, origin='local', deviceLabel='本机'))
        remote = {}
        for key,(label,seen,seq,items,details) in devices.items():
            for row in items:
                raw = row['id']
                if key == self.home and raw in local_ids:
                    continue
                uid = 'sync.' + key + '.' + raw
                rows.append(dict(row, id=uid, origin='server', device=key,
                                 deviceLabel=label or key, stale=state!='已同步' or now-seen>48,
                                 seen=seen))
                remote[uid] = details[raw]
        self.sync = dict(mode=self.mode, state=state, devices=len(devices))
        self.rows = sorted(rows, key=lambda r:r['last'], reverse=True)
        self.remote = remote
        self._signature = signature
        self.rev += 1

    def detail(self, uid):
        if uid in self.remote:
            return self.remote[uid]
        return self.local.detail(uid) if self.local else dict(nodes=[], events=[])

    def data(self, uid):
        return json.dumps(dict(rev=self.rev, rows=self.rows, sync=self.sync,
                               **self.detail(uid)), ensure_ascii=False).encode()
