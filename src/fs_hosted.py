"""Browser view of relay snapshots. No local log access or credentials on disk."""
from contextlib import closing
from hashlib import sha256
import base64
import gzip
from functools import lru_cache
import json
from pathlib import Path
import re
import secrets
import threading
import time
from urllib.parse import parse_qs, unquote, urlsplit

import fs_sync
import fs_pair
import fs_push
import fs_relay
import monitor


LIFETIME = 1800
MAX_SESSIONS = 32
LOGIN = """<!doctype html>
<html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>RelayComb · 登录</title>
<link rel="icon" href="/apple-touch-icon.png">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<meta name="apple-mobile-web-app-title" content="RelayComb">
<style>
*{box-sizing:border-box}
body{margin:0;min-height:100dvh;display:grid;place-items:center;padding:24px;color:#223e37;
font:15px -apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif;
background:radial-gradient(#71644320 .8px,transparent 1px) 0 0/18px 18px,
radial-gradient(ellipse at 8% 105%,#c7e6dd,transparent 57%),linear-gradient(135deg,#fafaf9,#e7e5f3)}
main{width:min(400px,100%);border-radius:27px;padding:clamp(22px,6vw,36px);
border:1px solid white;background:linear-gradient(150deg,#ffffffed,#ffffffa8);backdrop-filter:blur(24px);
box-shadow:0 1px 3px #32483c21,0 17px 46px #3a504419}
header{display:flex;align-items:center;gap:10px;font:650 24px -apple-system,BlinkMacSystemFont,sans-serif;letter-spacing:-.7px}
svg{width:34px;height:34px;color:#167d69}
h1{font-size:21px;margin:28px 0 6px}
p{margin:0 0 25px;color:#61746c;font-size:14px;line-height:1.6}
label{display:block;font-size:13px;font-weight:600}
button,input{font:inherit;color:inherit;border-radius:13px;width:100%;padding:12px 14px;border:1px solid #c7d0c7}
input{background:#fafaf6;box-shadow:inset 0 2px 4px #42301612;margin-top:8px;font-size:16px}
button{border-radius:25px;cursor:pointer;margin-top:11px;background:linear-gradient(#fff,#f1f1ea);box-shadow:0 2px 3px #47392418}
button[type=submit]{background:linear-gradient(#379b83,#166956);font-weight:600;color:#fff;
border:1px solid #116b59;box-shadow:inset 0 1px 2px #c0eee4,0 2px 1px #145446}
button:active{translate:0 1px} :focus-visible{outline:3px solid #20998388;outline-offset:3px}
#notice{color:#be472f;font-size:13px}#notice:not(:empty){margin-top:12px}
@media(prefers-color-scheme:dark){body{background:radial-gradient(ellipse at 5% 100%,#193b37,#0c1620);color:#e5efe9}
main{background:linear-gradient(135deg,#223840,#192a32);border-color:#50625d;box-shadow:0 20px 60px #0003}
button,input{background:#192e35;border-color:#475b60}p{color:#b3c6c1}svg{color:#76d2ba}#notice{color:#ffac91}}
</style>
<main><header><svg viewBox="0 0 32 32" stroke="currentColor" stroke-width="1.7" fill="none">
<path d="M4 10 16 3l12 7v13l-12 7-12-7Z M4 10l12 7 12-7M16 17v13"/><path stroke-width="3" d="m10 14 6-4 6 4"/></svg>RelayComb</header>
<h1>查看多设备协作</h1><p>输入管理设备显示的配对码，核对数字后确认。默认登录 30 分钟。</p>
<label id="trustOption" hidden><input type="checkbox" id="remember" name="remember" value="yes"
 form="readerLogin" style="width:auto;height:auto;margin:0 6px 12px 0">信任此设备 30 天（仅限私人设备）</label>
<form id="pair" autocomplete="off">
<label>配对码<input id="pin" required inputmode="numeric" autocomplete="one-time-code" maxlength="8" pattern="[0-9]{8}" placeholder="8 位数字"></label>
<button type="submit">配对此浏览器</button>
<p role="status" id="pairNote" style="margin:10px 0 18px"></p></form>
<details><summary>使用原有查看密钥</summary>
<form method="post" id="readerLogin" action="/login" autocomplete="off" style="margin-top:12px">
<label>查看密钥<input required type="password" name="token" id="token" maxlength="4096"
autocomplete="off" placeholder="reader.json 中的 token"></label>
<div id="notice" role="alert">ERROR_TEXT</div>
<button type="submit">登录查看</button>
<button type="button" id="pick">选择 reader.json</button>
<input type="file" accept=".json,application/json" id="file" hidden>
</form></details></main>
<script>
const pair = document.getElementById('pair'), note = document.getElementById('pairNote');
document.getElementById('trustOption').hidden = location.protocol !== 'https:';
if(document.getElementById('notice').textContent) document.querySelector('details').open = true;
async function post(action, data) {
  const r = await fetch('/pair/'+action,{method:'POST',redirect:'error',cache:'no-store',
    headers:{'Content-Type':'application/json','X-RelayComb':'pair'},body:JSON.stringify(data)});
  if (!r.ok) throw Error(r.status === 429 ? '尝试过多，请稍后再试。' :
    r.status === 410 ? '配对码已失效，请重新获取。' : '无法配对，请检查服务器或使用原有查看密钥。');
  return r;
}
pair.onsubmit = async e => {
  e.preventDefault();
  const button = pair.querySelector('button'), pin = document.getElementById('pin');
  if(button.disabled) return;
  button.disabled = pin.disabled = true;
  try {
    const request = {code:pin.value,name:'Web 浏览器'};
    if (document.getElementById('remember').checked) request.remember = 'yes';
    const {ticket,check,seconds} = await (await post('claim',request)).json();
    note.textContent = '请在管理设备核对 '+check+'，确认后自动打开。';
    const end = Date.now()+1000*seconds;
    while(Date.now()<end) {
      await new Promise(resolve=>setTimeout(resolve,1800));
      if ((await post('redeem',{ticket})).status===200) {location.replace('/view/');return;}
    }
    note.textContent = '配对已超时，请重新获取。';
  } catch(err) {note.textContent=err.message;}
  finally {button.disabled=pin.disabled=false;pin.value='';}
};
const file = document.getElementById('file'), token = document.getElementById('token');
document.getElementById('pick').onclick = () => file.click();
file.onchange = async () => {
  if (!file.files.length) return;
  const note = document.getElementById('notice');
  try {
    if (file.files[0].size > 8192) throw Error();
    const reader = JSON.parse(await file.files[0].text());
    if ('device' in reader || !/^[A-Za-z0-9_-]{43}$/.test(reader.token)) throw Error();
    if (reader.url && new URL(reader.url).origin !== location.origin &&
        !confirm('文件地址与当前地址不同。确认将查看密钥发送至 '+location.origin+' 吗？')) return;
    token.value = reader.token;
    note.textContent = '';
    token.form.requestSubmit();
  } catch {
    token.value = '';
    file.value = '';
    note.textContent = '请选择服务器签发的查看凭据，不能使用上报凭据。';
  }
};
</script></html>"""
LOGOUT = """<form method="post" action="/logout" style="margin:0">
<button type="submit" title="退出登录" aria-label="退出登录" style="padding:5px">
<svg viewBox="0 0 20 20"><path d="M9 3H3v14h6 M8 10h10 M14 6l4 4-4 4"/></svg>
</button></form>"""


@lru_cache(maxsize=1)
def app_icon():
    page = Path(__file__).with_name("index.html").read_text(encoding="utf-8")
    data = re.search(r'<link rel="icon" type="image/png" href="data:image/png;base64,([A-Za-z0-9+/=]+)">', page)
    return base64.b64decode(data[1],validate=True) if data else b""


def accepts_gzip(headers):
    for line in headers.get_all("Accept-Encoding", []):
        for entry in line.lower().split(","):
            coding, _, params = entry.partition(";")
            if coding.strip() != "gzip":
                continue
            if not params.strip():
                return True
            weight = re.fullmatch(r"q\s*=\s*(0(?:\.\d{0,3})?|1(?:\.0{0,3})?)", params.strip())
            return bool(weight and float(weight[1]) > 0)
    return False


# Cache the two static page templates, never a nonce or task data.
@lru_cache(maxsize=2)
def dashboard_html(allow_renaming=False):
    page = Path(__file__).with_name("index.html").read_text(encoding="utf-8")
    page = page.replace("<style>", '<link rel="apple-touch-icon" href="/apple-touch-icon.png"><style>',1)
    return (page.replace("<main>", '<main data-hosted="true">', 1)
            .replace("本地只读", "服务器快照" if allow_renaming else "服务器只读")
            .replace("正在索引本地会话", "正在读取服务器快照")
            .replace('<button id="finish"', LOGOUT + '<button id="finish"', 1))


class Snapshot:
    """One bounded, immutable projection per current aggregate and stale-device set."""
    def __init__(self, devices, stale, revision):
        self.rev = revision
        self.sync = dict(mode="server", state="已同步", devices=len(devices))
        if getattr(devices,"usage",None):self.sync["usage"]=devices.usage
        self.rows, self.details = [], {}
        for key, (label, seen, _, rows, details) in devices.items():
            for row in rows:
                uid = "sync." + key + "." + row["id"]
                self.rows.append(dict(row, id=uid, origin="server", device=key,
                                      deviceLabel=label or key, stale=key in stale, seen=seen))
                self.details[uid] = details[row["id"]]
                monitor.index_issues(self.rows[-1], self.details[uid])
        self.rows.sort(key=lambda r: r["last"], reverse=True)

    def detail(self, uid):
        return self.details.get(uid, {"nodes": [], "events": []})

    def alerts(self):
        # One signal per fresh task. Routine tool calls and heartbeat changes
        # must not create more notifications for the same outstanding wait.
        counts = dict(wait=0, fail=0, done=0)
        active = []
        for row in self.rows:
            if row["stale"]:
                continue
            signals = row.get("signals", {})
            if signals.get("失败") or signals.get("中断"):
                kind = "fail"
            elif signals.get("等待确认"):
                kind = "wait"
            elif any(n["path"] == "/root" and n["state"] == "完成"
                     for n in self.detail(row["id"])["nodes"]):
                kind = "done"
            else:
                continue
            counts[kind] += 1
            active.append((row["id"], kind))
        stamp = sha256(json.dumps(sorted(active)).encode()).hexdigest()[:32]
        return dict(counts, stamp=stamp)

    def data(self, uid):
        return json.dumps(dict(rev=self.rev, rows=self.rows, sync=self.sync,
                               **self.detail(uid)), ensure_ascii=False).encode()


def external_origin(value):
    if not value:
        return None
    u = urlsplit(value)
    if (not u.hostname or not re.fullmatch(r"[a-z0-9.-]+", u.hostname)
            or u.port == 0 or value != "https://" + u.hostname +
            (f":{u.port}" if u.port and u.port != 443 else "")):
        raise ValueError("Use a canonical HTTPS origin such as https://sync.example.org")
    return value


class Hosted:
    def __init__(self, port, origin, open_db=None):
        self.open_db = open_db
        self.origin = origin or f"http://127.0.0.1:{port}"
        self.host = urlsplit(self.origin).netloc
        self.secure = bool(origin)
        self.cookie = "__Host-RelayComb" if origin else f"RelayComb{port}"
        self.sessions = {}
        self.push = fs_push.Notifications()
        self.session_lock = threading.RLock()
        self.read_lock = threading.Lock()
        self.projections = {}  # Separate at most two representations (rename capable or read only).

    def session(self, sid, *, login=None, remove=False, remember=False):
        with self.session_lock:
            now = time.monotonic()
            for key, (expiry, _) in list(self.sessions.items()):
                if expiry <= now:
                    self.push.remove(key)
                    del self.sessions[key]
            if remove or login:
                self.sessions.pop(sid, None)
                self.push.remove(sid)
                if sid and self.secure and self.open_db:
                    with closing(self.open_db()) as db, db:
                        db.execute("DELETE FROM browser_sessions WHERE sid_hash=? AND origin=?",
                                   (fs_pair.digest(sid), self.origin))
                if remove:
                    return None
            if login:
                if remember:
                    if not self.secure or not self.open_db:
                        raise ValueError("Trusted login requires HTTPS")
                    sid = secrets.token_urlsafe(32)
                    stamp = int(time.time())
                    with closing(self.open_db()) as db, db:
                        db.execute("DELETE FROM browser_sessions WHERE expires<=?", (stamp,))
                        db.execute("INSERT INTO browser_sessions VALUES(?,?,?,?)",
                                   (fs_pair.digest(sid), login, self.origin, stamp + fs_pair.TRUST_LIFE))
                        db.execute("""DELETE FROM browser_sessions WHERE rowid IN
                            (SELECT rowid FROM browser_sessions ORDER BY expires DESC,rowid DESC LIMIT -1 OFFSET ?)""",
                                   (MAX_SESSIONS,))
                    return sid
                if len(self.sessions) >= MAX_SESSIONS:
                    oldest=next(iter(self.sessions))
                    self.push.remove(oldest)
                    del self.sessions[oldest]
                sid = secrets.token_urlsafe(32)
                self.sessions[sid] = (now + LIFETIME, login)
                return sid
            if sid and sid not in self.sessions and self.secure and self.open_db:
                with closing(self.open_db()) as db:
                    row = db.execute("""SELECT key_hash FROM browser_sessions
                        WHERE sid_hash=? AND origin=? AND expires>?""",
                                     (fs_pair.digest(sid), self.origin, int(time.time()))).fetchone()
                    return row[0] if row and fs_pair.reader(db, row[0]) else None
            return self.sessions.get(sid, (None, None))[1]

    def load(self, db, key, read_all):
        with self.read_lock:
            role = bool(db.execute("SELECT 1 FROM peers WHERE device='' AND key_hash=?", (key,)).fetchone())
            previous, devices, stale, snapshot = self.projections.get(role, (None, {}, None, None))
            status, raw, tag = read_all(db, key, previous)
            if status == 401:
                return None
            if status == 200:
                devices = fs_sync.decode(json.loads(raw), "all")
            now = time.time()
            expired = tuple(k for k, data in devices.items() if now - data[1] > 48)
            if status == 200 or expired != stale:
                snapshot = Snapshot(devices, expired, secrets.randbelow(2**53 - 1) + 1)
                self.projections[role] = tag, devices, expired, snapshot
            return snapshot

    def reply(self, req, code, body=b"", *, html=False, location=None, cookie=None, etag=None, dashboard=False,
              remember=False):
        nonce = secrets.token_urlsafe(24)
        if html or dashboard:
            body = body.replace("<script>", f'<script nonce="{nonce}">', 1).encode()
        req.send_response(code)
        req.send_header("Cache-Control", "private, no-store")
        if self.secure:
            req.send_header("Strict-Transport-Security", "max-age=86400")
        req.send_header("Referrer-Policy", "same-origin")
        req.send_header("X-Content-Type-Options", "nosniff")
        req.send_header("X-Frame-Options", "DENY")
        req.send_header("Cross-Origin-Resource-Policy", "same-origin")
        req.send_header("Cross-Origin-Opener-Policy", "same-origin")
        req.send_header("Content-Security-Policy",
                        "default-src 'none'; frame-ancestors 'none'; form-action 'self'; "
                        "base-uri 'none'; img-src 'self' data:; style-src 'unsafe-inline'; connect-src 'self'; "
                        f"script-src 'nonce-{nonce}'")
        if dashboard:
            # Only the static UI uses compression. Login and snapshot bodies
            # are separate responses and never share its compression context.
            req.send_header("Vary", "Accept-Encoding")
            if accepts_gzip(req.headers):
                body = gzip.compress(body, compresslevel=3, mtime=0)
                req.send_header("Content-Encoding", "gzip")
        if cookie is not None:
            age = (fs_pair.TRUST_LIFE if remember else LIFETIME) if cookie else 0
            req.send_header("Set-Cookie", f"{self.cookie}={cookie}; Max-Age={age}; Path=/; "
                            "HttpOnly; SameSite=Strict" + ("; Secure" if self.secure else ""))
        if location:
            req.send_header("Location", location)
        if etag:
            req.send_header("ETag", etag)
        if code != 304:
            mime = "text/html" if html or dashboard else "application/json"
            req.send_header("Content-Type", mime + "; charset=utf-8")
            req.send_header("Content-Length", str(len(body)))
        req.end_headers()
        if body:
            req.wfile.write(body)

    def login(self, req, db, old):
        if not req.server.allowed("web:login"):
            return self.reply(req, 429)
        lengths = req.headers.get_all("Content-Length", [])
        if (req.headers.get_content_type() != "application/x-www-form-urlencoded"
                or len(lengths) != 1 or not re.fullmatch("[0-9]{1,5}", lengths[0])
                or not 0 < int(lengths[0]) <= 8192):
            return self.reply(req, 400)
        try:
            raw = req.rfile.read(int(lengths[0]))
            data = parse_qs(raw.decode("ascii"), strict_parsing=True, max_num_fields=2, keep_blank_values=True)
            remember = self.secure and data.get("remember") == ["yes"]
            if len(data["token"]) != 1 or set(data) != ({"token", "remember"} if remember else {"token"}):
                raise ValueError()
            token = data["token"][0].strip()
            if token.startswith("{"):
                reader = json.loads(token)
                if not isinstance(reader, dict) or "device" in reader:
                    raise ValueError()
                token = reader["token"]
            if len(raw) != int(lengths[0]) or not re.fullmatch(r"[A-Za-z0-9_-]{43}", token):
                raise ValueError()
            key = sha256(token.encode()).digest()
            if not fs_pair.reader(db, key):
                raise ValueError()
        except (ValueError, KeyError, TypeError, RecursionError):
            return self.reply(req, 401, LOGIN.replace("ERROR_TEXT", "查看密钥无效，请重新登录。"), html=True)
        sid = self.session(old, login=key, remember=remember)
        return self.reply(req, 303, location="/view/", cookie=sid, remember=remember)

    def route(self, req, connect, read_all):
        h = req.headers
        write = req.command == "POST"
        if h.get_all("Host", []) != [self.host] or "Transfer-Encoding" in h:
            return self.reply(req, 403)
        if not write and req.path in ("/apple-touch-icon.png","/favicon.ico"):
            icon = app_icon()
            req.send_response(200 if icon else 404)
            req.send_header("Content-Type","image/png")
            req.send_header("X-Content-Type-Options","nosniff")
            req.send_header("Content-Length",str(len(icon)))
            req.send_header("Cache-Control","public, max-age=86400")
            req.end_headers()
            req.wfile.write(icon)
            return
        # Public, static sign-in page. Never include any session or device data.
        if not write and req.path == "/":
            return self.reply(req, 200, LOGIN.replace("ERROR_TEXT", ""), html=True)
        if write or "Origin" in h:
            if h.get_all("Origin", []) != [self.origin]:
                return self.reply(req, 403)
        if h.get("Sec-Fetch-Site", "none") not in ("same-origin", "none"):
            return self.reply(req, 403)
        cookies = re.findall(r"(?:^|;\s*)" + self.cookie + r"=([A-Za-z0-9_-]{43})(?:;|$)",
                             h.get("Cookie", ""))
        sid = cookies[0] if cookies else ""
        if write and req.path == "/logout":
            self.session(sid, remove=True)
            return self.reply(req, 303, location="/", cookie="")
        with closing(connect(req.server.database)) as db:
            if write and req.path == "/login":
                return self.login(req, db, sid)
            path, has_query, query = req.path.partition("?")
            if req.path == "/view/alerts" and not write:
                if not self.secure:
                    return self.reply(req, 403)
                if not req.server.allowed("web:read"):
                    return self.reply(req, 429)
                key = self.session(sid)
                snapshot = self.load(db, key, read_all) if key else None
                if not snapshot:
                    return self.reply(req, 401)
                return self.reply(req, 200, json.dumps(snapshot.alerts()).encode())
            if path == '/view/history' and not write:
                if h.get_all('X-RelayComb',[])!=['operations']:return self.reply(req,403)
                import fs_history
                status,out=fs_history.read(req,db,self.session(sid),query)
                return self.reply(req,status,json.dumps(out).encode())
            if (req.path == '/view/operations' and not write) or (req.path == '/view/continuity' and write):
                if h.get_all('X-RelayComb',[])!=['operations']:
                    return self.reply(req,403)
                status,out=fs_relay.serve(req,db,self.session(sid),write)
                return self.reply(req,status,json.dumps(out).encode())
            if write and req.path=='/view/push':
                if not self.secure or h.get_all('X-RelayComb',[])!=['push']:
                    return self.reply(req,403)
                key=self.session(sid)
                if not key or not fs_pair.reader(db,key):return self.reply(req,401)
                if not req.server.allowed('web:read'):return self.reply(req,429)
                error,raw=req.json_body(1024)
                if error:return self.reply(req,error)
                with self.session_lock:
                    if self.session(sid) != key:return self.reply(req,401)
                    from fs_server import unique_object
                    data=json.loads(raw.decode(),object_pairs_hook=unique_object)
                    if isinstance(data,dict) and set(data)=={"reference"}:
                        result,out=self.push.resolve(sid,data["reference"])
                    else:
                        result,out=self.push.subscribe(sid,data),{}
                if result==200 and out.get("taskID"):
                    # Do not disclose a removed reporter's old task or node.
                    snapshot=self.load(db,key,read_all)
                    task,node=out["taskID"],out["node"]
                    if (not snapshot or task not in snapshot.details or
                            (node and sum(n["path"]==node for n in snapshot.details[task]["nodes"])!=1)):
                        return self.reply(req,404,b"{}")
                return self.reply(req,result,json.dumps(out).encode())
            if write and req.path == "/view/task-name":
                if h.get_all("X-RelayComb") != ["rename"]:
                    return self.reply(req, 403)
                return self.reply(req, req.rename(db, self.session(sid)), b"{}")
            if write or path != "/view/":
                return self.reply(req, 404)
            key = self.session(sid)
            if key and not req.server.allowed("web:read"):
                return self.reply(req, 429)
            if not has_query:
                # Authenticate before serving the shell. Delay decoding the
                # project snapshots until the first actual data request.
                if not key or not fs_pair.reader(db, key):
                    self.session(sid, remove=True)
                    return self.reply(req, 303, location="/")
                editable = req.server.allow_renaming and not fs_pair.viewer(db, key)
                scope = sha256(("resume:" + sid).encode()).hexdigest()[:32]
                page = dashboard_html(editable).replace('<main data-hosted="true"',
                    f'<main data-hosted="true" data-resume="{scope}"', 1)
                return self.reply(req, 200, page, dashboard=True)
            snapshot = self.load(db, key, read_all) if key else None
            if not snapshot:
                self.session(sid, remove=True)
                return self.reply(req, 401)
            tag = f'"{snapshot.rev}"'
            if h.get("If-None-Match") == tag:
                return self.reply(req, 304, etag=tag)
            return self.reply(req, 200, monitor.dashboard(snapshot, unquote(query)), etag=tag)
