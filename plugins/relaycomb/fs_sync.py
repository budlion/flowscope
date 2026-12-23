"""RelayComb sync client. No I/O on import. A local viewer needs no credentials."""
import gzip
import hashlib
import http.client
import json
import os
import re
import tempfile
import threading
import time
import unicodedata
from pathlib import Path
from urllib.parse import urlsplit

DEVICE = re.compile(r'[A-Za-z0-9_-]{1,64}')
MAX_RESPONSE = 18 * 1024 * 1024
MODES = ('local', 'server', 'hybrid','ssh')


def config_dir():
    return Path(os.environ.get('RELAYCOMB_CONFIG_DIR') or Path.home()/'.config/relaycomb')


def task_id(uid):
    return hashlib.sha256(uid.encode('utf-8')).hexdigest()[:32]


def write_config(name, value):
    root = config_dir()
    root.mkdir(mode=0o700, parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile('w', dir=root, delete=False) as f:
        tmp = Path(f.name)
        try:
            # Reporter state can contain a 2 MiB pending snapshot. Avoid the
            # per-token writes of dump() while preserving the atomic fsync.
            f.write(json.dumps(value, ensure_ascii=False, separators=(',', ':')))
            f.flush()
            os.fsync(f.fileno())
            os.replace(tmp, root / (name + '.json'))
        finally:
            tmp.unlink(missing_ok=True)


def task_name(value):
    """Only an explicit empty string resets a title. Keep labels on one line."""
    if not isinstance(value, str):
        raise ValueError('Invalid name')
    if value == '':
        return ''
    name = unicodedata.normalize('NFC', value).strip()
    if (not 1 <= len(name) <= 64 or
            any(not ch.isprintable() and ch != '\u200d' for ch in value) or
            not name.strip(' \u200d')):
        raise ValueError('Invalid name')
    return name


class LocalNames:
    """Viewer-only aliases. The reporter always uses the unmodified log store."""
    def __init__(self):
        self.path = config_dir() / 'task-names.json'
        self.version = None
        self.names = {}

    def read(self):
        try:
            data = json.loads(self.path.read_bytes())
        except FileNotFoundError:
            return {}
        if not isinstance(data, dict):
            raise ValueError('Invalid task names')
        return {key: task_name(value) for key, value in data.items()}

    def changed(self):
        try:
            stat = self.path.stat()
            version = stat.st_ino, stat.st_mtime_ns
        except FileNotFoundError:
            version = None
        except OSError:
            return False
        if self.version == version:
            return False
        try:
            self.names = self.read()
        except (OSError, ValueError, RecursionError):
            return False
        self.version = version
        return True

    def apply(self, row):
        row['canRename'] = True
        name = self.names.get(task_id(row['id']))
        if name:
            row.update(title=name, renamed=True)

    def save(self, uid, name):
        import fcntl
        self.path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        with self.path.with_suffix('.lock').open('a') as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            names = self.read()
            key = task_id(uid)
            names.pop(key, None)
            if name:
                names[key] = name
            write_config('task-names', names)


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


def pair_request(host,port,action,param):
    """A local Web or CLI pairing exchange. Never include the saved reader."""
    u=urlsplit(endpoint(host,port))
    if action=='claim' and isinstance(param,str) and re.fullmatch('[0-9]{8}',param):
        data={'code':param,'name':'RelayComb · Desktop'}
    elif action=='redeem' and isinstance(param,str) and re.fullmatch('[A-Za-z0-9_-]{43}',param):
        data={'ticket':param}
    else:
        raise ValueError('请输入 8 位配对码')
    typ=http.client.HTTPSConnection if u.scheme=='https' else http.client.HTTPConnection
    conn=typ(u.hostname,u.port,timeout=6)
    try:
        conn.request('POST','/v1/pair/'+action,json.dumps(data).encode(),{'Content-Type':'application/json'})
        response=conn.getresponse()
        raw=response.read(2049)
        if response.status==202 and action=='redeem':return {}
        if response.status==429:raise ValueError('尝试过多，请稍后重试')
        if response.status==410:raise ValueError('配对码过期、失效或已被使用')
        if response.status!=200 or len(raw)>2048:raise ValueError('配对失败，请确认服务端支持配对')
        result=json.loads(raw)
        if isinstance(result,dict):
            if action=='claim' and re.fullmatch('[0-9]{6}',str(result.get('check',''))) and re.fullmatch('[A-Za-z0-9_-]{43}',str(result.get('ticket',''))):
                return {'ticket':result['ticket'],'check':result['check']}
            if action=='redeem' and re.fullmatch('[A-Za-z0-9_-]{43}',str(result.get('token',''))):
                return {'token':result['token']}
        raise ValueError('配对响应无效')
    except (http.client.HTTPException, OSError, RecursionError, json.JSONDecodeError):
        raise ValueError('配对连接中断，请稍后再试') from None
    finally:
        conn.close()


class UploadSession(dict):
    """One reporter's configuration. Negotiated state is never serialized."""
    gzip_origin = None
    # (origin, seq, digest, {task: detail digest}) of the last snapshot the relay
    # acknowledged, then its device and, if the relay offered ordered row patches,
    # {row digest: position}. Digests only, in memory only. A restart sends a full snapshot.
    delta_base = None
    last_transfer = None


DELTA = 'RelayComb-Delta'
ROWS = 'RelayComb-Rows'  # Offered separately: a v1 reporter must not see a changed delta offer.


def _canonical(obj):
    # Byte for byte the relay's canonical form, so both sides derive one digest.
    return json.dumps(obj, ensure_ascii=False, separators=(',', ':'),
                      sort_keys=True, allow_nan=False).encode()


def _marks(payload):
    """A digest per task detail, or None for a payload that cannot use a delta."""
    details = payload.get('details') if isinstance(payload, dict) else None
    if (not isinstance(details, dict) or not isinstance(payload.get('rows'), list) or
            type(payload.get('seq')) is not int or {'base','reuse','deleted','order'} & payload.keys() or
            not all(isinstance(uid, str) for uid in details)):
        return None
    try:
        return {uid: hashlib.sha256(_canonical(item)).hexdigest() for uid, item in details.items()}
    except (TypeError, ValueError, RecursionError):
        return None


def _row_marks(payload):
    """One digest per row in order, or None for rows a patch cannot reference."""
    rows = payload['rows']
    if len(rows) > 128 or not all(isinstance(row, dict) for row in rows):
        return None
    try:
        return [hashlib.sha256(_canonical(row)).digest() for row in rows]
    except (TypeError, ValueError, RecursionError):
        return None


def _order(rows, digests, index):
    """Every row in order: its base position, a [start, count] run of positions, or itself."""
    order, found = [], False
    for row, mark in zip(rows, digests):
        at = index.get(mark)
        if at is None:
            order.append(row)
            continue
        found = True
        last = order[-1] if order else None
        if type(last) is int and last + 1 == at:
            order[-1] = [last, 2]
        elif type(last) is list and last[0] + last[1] == at:
            last[1] += 1
        else:
            order.append(at)
    return order if found else None


def _delta(payload, base, marks, digests=None):
    """Ordered rows, changed details, and a manifest of what the relay keeps.

    Rows are complete unless digests are given and the base negotiated row
    patches for this exact device. Then unchanged rows become references."""
    seq, digest, old = base[1:4]
    if marks is None or payload['seq'] <= seq:
        return None
    reuse = {uid: mark for uid, mark in marks.items() if old.get(uid) == mark}
    order = None
    if digests is not None and len(base) > 5 and base[5] and base[4] == payload.get('device'):
        order = _order(payload['rows'], digests, base[5])
    if not reuse and order is None:
        return None
    delta = {name: value for name, value in payload.items() if name != 'details'}
    if order is not None:
        del delta['rows']
        delta['order'] = order
    delta.update(base=dict(seq=seq, digest=digest), reuse=reuse,
                 details={uid: item for uid, item in payload['details'].items() if uid not in reuse},
                 deleted=sorted(old.keys() - marks.keys()))
    return delta


def _acknowledged(origin, payload, marks, offer, rows='', digests=None):
    """A base exists only if the relay stored exactly the snapshot digested here."""
    match = re.fullmatch('1;base=([0-9a-f]{64})', offer.strip()) if isinstance(offer, str) else None
    if not match:
        return None
    if marks is None:
        marks = _marks(payload)
    try:
        if marks is None or hashlib.sha256(_canonical(payload)).hexdigest() != match[1]:
            return None
    except (TypeError, ValueError, RecursionError):
        return None
    index = None
    if isinstance(rows, str) and rows.strip() == '1':
        if digests is None:
            digests = _row_marks(payload)
        if digests:
            index = {mark: at for at, mark in enumerate(digests)}
            if len(index) != len(digests):
                index = None
    return origin, payload['seq'], match[1], marks, payload.get('device'), index


def exchange(config, payload=None, etag='', *, rename=None, continuity=False, history=False, history_query=''):
    """No redirects or proxy environment. Never give a renderer credentials."""
    u = urlsplit(validate('reporter' if payload is not None else 'reader', config)['url'])
    typ = http.client.HTTPSConnection if u.scheme == 'https' else http.client.HTTPConnection
    headers = {'Authorization': 'Bearer '+config['token'], 'Accept': 'application/json'}
    body = None
    path = '/v1/snapshots'
    if history_query and not history:raise ValueError('Query requires history')
    if history:
        if payload is not None or rename is not None or continuity:raise ValueError('History is read only')
        path='/v1/history'
        if history_query:
            import fs_history
            path+='?'+fs_history.normalize_query(history_query)
    elif continuity:
        if payload is not None:raise ValueError('Reporter cannot share a checkpoint')
        path='/v1/continuity'
        payload=rename
    elif rename is not None:
        if payload is not None:
            raise ValueError('Ambiguous operation')
        path = '/v1/task-name'
        payload = rename
    if payload is not None:
        body = json.dumps(payload, ensure_ascii=False, separators=(',', ':'), allow_nan=False).encode()
        if len(body) > 2*1024*1024:
            raise ValueError('Snapshot too large')
        headers['Content-Type'] = 'application/json'
    elif etag:
        headers['If-None-Match'] = etag
    upload = isinstance(config, UploadSession) and path == '/v1/snapshots' and body is not None
    # body stays the complete snapshot. current is what this attempt transfers.
    current, marks, digests, squeeze = body, None, None, False
    patch_rows = False
    if upload:
        config.last_transfer = None
        squeeze = config.gzip_origin == config['url']
        config.gzip_origin = None  # Any failed negotiation reverts to plain JSON.
        base, config.delta_base = config.delta_base, None  # And to a complete snapshot.
        if (base and base[0] == config['url'] and
                (len(base) == 4 or base[4] == payload.get('device'))):
            marks = _marks(payload)
            if marks is not None and len(base) > 5 and base[5]:
                digests = _row_marks(payload)
            delta = _delta(payload, base, marks, digests)
            if delta is not None:
                small = json.dumps(delta, ensure_ascii=False, separators=(',', ':'), allow_nan=False).encode()
                if len(small) < len(body):
                    current = small
                    patch_rows = 'order' in delta

    def coded(data):
        headers.pop('Content-Encoding', None)
        # Preserve compression for a large projection even when reuse shrinks
        # its manifest below the normal gzip threshold.
        if squeeze and len(body) >= 4096:
            compressed = gzip.compress(data, compresslevel=1, mtime=0)
            if len(compressed) < len(data):
                headers['Content-Encoding'] = 'gzip'
                return compressed
        return data

    wire = coded(current)
    # At most three requests: a delta, the full snapshot, the full snapshot uncompressed.
    while True:
        conn = typ(u.hostname, u.port, timeout=5)
        try:
            conn.request('POST' if body else 'GET', path, wire, headers)
            response = conn.getresponse()
            status = response.status
            raw = response.read(MAX_RESPONSE+1)
            if len(raw) > MAX_RESPONSE:
                raise ValueError('Response limit exceeded')
            if current is not body and status in (400, 412, 415):
                # The relay no longer holds that base (412) or was downgraded.
                # Resend the complete snapshot once under the identical sequence.
                # Only a relay that understood the delta is known to accept gzip.
                current = body
                squeeze = squeeze and status == 412
                wire = coded(current)
                continue
            if status in (400, 415) and 'Content-Encoding' in headers:
                # A downgraded hub may reject gzip as invalid JSON. Retry the
                # identical sequence once before applying legacy schema fallback.
                del headers['Content-Encoding']
                wire = current
                continue
            data = json.loads(raw) if raw and status in (200,409) else {}
            if not isinstance(data, dict):
                raise ValueError('Invalid snapshot')
            if (upload and status == 200 and type(data.get('seq')) is int
                    and data['seq'] == payload.get('seq')):
                if response.getheader('Accept-Encoding', '').strip().lower() == 'gzip':
                    config.gzip_origin = config['url']
                config.delta_base = _acknowledged(config['url'], payload, marks,
                                                  response.getheader(DELTA, ''),
                                                  response.getheader(ROWS, ''), digests)
                config.last_transfer = dict(full=len(body), sent=len(wire), delta=current is not body,
                                            row_patch=patch_rows and current is not body,
                                            gzip='Content-Encoding' in headers)
            return status, data, response.getheader('ETag', '')
        except (http.client.HTTPException, RecursionError) as err:
            raise OSError('Sync transport error') from err
        finally:
            conn.close()


class Devices(dict):
    """Keep the existing five-part device tuple for snapshot consumers."""
    def __init__(self):
        super().__init__()
        self.usage=[]


def valid_usage(items):
    if not isinstance(items,list) or len(items)>64:return False
    if not items:return True
    import fs_usage
    for item in items:
        if not isinstance(item,dict) or item.get('source') not in ('Codex 日志','CodexBar','手动','DeepSeek API'):
            return False
        expected=fs_usage._item(item.get('provider'),item.get('unit'),item.get('remaining'),
            item.get('asOf'),item.get('resetAt'),item.get('label'),item['source'])
        if 'slot' in item:
            if not expected or type(item['slot']) is not int or not 1<=item['slot']<=32:return False
            expected['slot']=item['slot']
        if expected!=item:return False
    return True


def decode(body, runtime):
    import fs_harness
    devices = body['devices']
    if not isinstance(devices, list) or len(devices) > 8:
        raise ValueError('Unexpected devices')
    result = Devices()
    for dev in devices:
        key = dev['device']
        if not DEVICE.fullmatch(key) or key in result or not isinstance(dev['label'], str):
            raise ValueError('Invalid device')
        items=dev.get('usage',[])
        if not valid_usage(items):raise ValueError('Invalid shared usage')
        result.usage.extend(dict(item,deviceLabel=dev['label']) for item in items
                            if runtime in ('all',item['provider']))
        rows = []
        details = {}
        for r in dev['rows']:
            uid = r['id']
            if not re.fullmatch('[a-zA-Z0-9_.-]{1,256}', uid) or uid in details:
                raise ValueError('Invalid task')
            if runtime != 'all' and r['runtime'] != runtime:
                continue
            detail = dev['details'][uid]
            if (any(type(r.get(field, False)) is not bool for field in ('canRename','renamed')) or
                not all(isinstance(r[k], str) for k in ('runtime','project','title','cwd','start','last'))
                or not isinstance(r['count'], int) or not isinstance(r['active'], bool)
                or not isinstance(detail['nodes'], list) or not isinstance(detail['events'], list)
                or any(not isinstance(n,dict) or not fs_harness.valid_trace(n) or
                       not all(isinstance(n[k], str) for k in ('path','state','last','start','nick','model'))
                       for n in detail['nodes'])
                or any(not all(isinstance(e[k], str) for k in ('time','kind','src','dst','text'))
                       for e in detail['events'])):
                raise ValueError('Invalid task data')
            if 'ops' in r:
                from fs_ops import valid
                if not valid(r['ops']):raise ValueError('Invalid delivery evidence')
            # The viewer derives this index from the validated graph.
            r.pop('signals',None)
            rows.append(r)
            details[uid] = detail
        result[key] = (dev['label'], float(dev['seen']), int(dev['seq']), rows, details)
    return result



def reporter_here():
    # Even an unreadable writer config must not silently reveal local transcripts.
    return (config_dir() / 'reporter.json').exists()


def client_settings():
    if reporter_here():
        return {'mode': 'server'}
    if (config_dir() / 'client.json').exists():
        return load_config('client')
    return {}


def tunnel():
    """Managed separately from the viewer. Only map the configured exact destination."""
    try:
        c = json.loads((config_dir() / 'tunnel.json').read_bytes())
        if (isinstance(c['host'], str) and c['host'] and
                all(type(c[k]) is int and 1 <= c[k] <= 65535 for k in ('port','local_port'))):
            return c
    except (OSError, ValueError, KeyError, TypeError):
        pass


def endpoint(host, port):
    import ipaddress
    if not isinstance(host, str) or type(port) is not int or not 1 <= port <= 65535:
        raise ValueError('请输入服务器地址和 1 至 65535 之间的端口')
    host = host.strip().lower()
    if host.startswith('[') and host.endswith(']') and ':' in host:
        host = host[1:-1]
    try:
        if '%' in host:
            raise ValueError()
        ip = ipaddress.ip_address(host)
        host = str(ip)
        address = '['+host+']' if ip.version == 6 else host
    except ValueError:
        if (not host.isascii() or len(host)>253 or
            not all(re.fullmatch('[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?', p) for p in host.split('.'))):
            raise ValueError('请填写域名或 IP，不要加协议或路径') from None
        address = host
    link = tunnel()
    if link and host == link['host'] and port == link['port']:
        return 'http://127.0.0.1:' + str(link['local_port'])
    if host in ('127.0.0.1','::1'):
        return 'http://' + address + ':' + str(port)
    return 'https://' + address + ('' if port == 443 else ':' + str(port))


def connection_info(active=None):
    info = dict(host='', port=443, transport='HTTPS', saved=False, reporter=reporter_here())
    try:
        url = urlsplit((active or load_config('reader'))['url'])
        host, port = url.hostname, url.port or (443 if url.scheme=='https' else 80)
        link = tunnel()
        if link and host == '127.0.0.1' and url.scheme == 'http' and port == link['local_port']:
            return dict(info, host=link['host'], port=link['port'], transport='SSH', saved=True)
        return dict(info, host=host, port=port, transport='HTTPS' if url.scheme=='https' else '本机回环', saved=True)
    except (OSError, ValueError):
        if info['reporter']:
            try:
                url = urlsplit(load_config('reporter')['url'])
                if url.scheme=='https':
                    info.update(host=url.hostname,port=url.port or 443)
            except (OSError,ValueError):
                pass
        return info


def reader_for(host, port, token=''):
    url = endpoint(host, port)
    if not isinstance(token, str):
        raise ValueError('查看密钥格式无效')
    if not token:
        try:
            old = load_config('reader')
        except (OSError, ValueError):
            old = {}
        # Never send a saved credential to a different destination.
        if old:
            target = urlsplit(old['url'])
            if target.scheme=='https':
                old['url'] = 'https://' + target.netloc.lower().removesuffix(':443')
        if old.get('url') != url:
            raise ValueError('此地址尚未授权。请使用配对码或在高级设置中导入对应的查看凭据。')
        return old
    if not re.fullmatch(r'[A-Za-z0-9_-]{43}', token):
        raise ValueError('请使用 reader.json 内的查看密钥')
    return {'url':url, 'token':token}


def verified_reader(host, port, token=''):
    reader = reader_for(host, port, token)
    try:
        status, body, _ = exchange(reader)
        if status in (401,403):
            raise PermissionError()
        if status != 200:
            raise OSError()
        total = len(decode(body, 'all'))
    except PermissionError:
        raise ValueError('服务器拒绝了查看密钥，请检查 reader.json') from None
    except (OSError, ValueError, KeyError, TypeError, AttributeError, OverflowError, RecursionError):
        raise ValueError('无法验证服务器，请检查地址、端口、证书或 SSH 隧道') from None
    return reader, total


class ClientStore:
    """Only the network worker performs HTTP. Collection and UI use the last complete result."""
    def __init__(self, local, runtime, settings, *, native=None):
        self.writer_path = config_dir() / 'reporter.json'
        self.local, self.runtime = local, runtime
        self.mode, self.home = settings['mode'], settings.get('this_device','')
        if self.mode == 'server' or self.home or reporter_here():
            self.local, self.mode = None, 'server'
        self.remote = {}
        self.rows = []
        self._signature = None
        self._last_devices = None
        self.rev = 0
        self._etag = ''
        self._incoming = ('连接中', {})
        self._stop = threading.Event()
        self._first = threading.Event()
        self._worker = None
        try:
            self.reader = load_config('reader') if native is None else validate('reader',native)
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
        if self.local and self.writer_path.exists():
            self.local, self.mode = None, 'server'
            self._signature = None
        if self.local:
            self.local.scan()
        state, devices = self._incoming
        now = time.time()
        signature = (self.local.rev if self.local else 0, state, tuple(
            (key, label, seq, seen, now-seen > 48) for key,(label,seen,seq,_,_) in devices.items()))
        if self._last_devices is devices and self._signature == signature:
            return
        if self.local:
            for row in self.local.rows:
                rows.append(dict(row, origin='local', deviceLabel='本机'))
        remote = {}
        import monitor
        for key,(label,seen,seq,items,details) in devices.items():
            for row in items:
                raw = row['id']
                uid = 'sync.' + key + '.' + raw
                rows.append(dict(row, id=uid, origin='server', device=key,
                                 deviceLabel=label or key, stale=state!='已同步' or now-seen>48,
                                 seen=seen))
                remote[uid] = details[raw]
                monitor.index_issues(rows[-1], remote[uid])
        self.sync = dict(mode=self.mode, state=state, devices=len(devices))
        if state=='已同步' and getattr(devices,'usage',None):
            self.sync['usage']=devices.usage
        self.rows = sorted(rows, key=lambda r:r['last'], reverse=True)
        self.remote = remote
        self._signature = signature
        self._last_devices = devices
        self.rev += 1

    def detail(self, uid):
        if uid in self.remote:
            return self.remote[uid]
        return self.local.detail(uid) if self.local else dict(nodes=[], events=[])

    def data(self, uid):
        return json.dumps(dict(rev=self.rev, rows=self.rows, sync=self.sync,
                               **self.detail(uid)), ensure_ascii=False).encode()
