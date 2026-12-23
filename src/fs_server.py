"""RelayComb sync relay. Bind only to loopback, use SSH or a TLS reverse proxy."""
import argparse
import sys
from contextlib import closing
from functools import partial
from hashlib import sha256
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import re
import secrets
import sqlite3
import threading
import time
import zlib


if __name__ == "__main__":
    sys.path.insert(0, str(Path(__file__).resolve().parent))
import fs_pair
import fs_relay
import fs_harness
import fs_history

PORT = 8768
MAX_BODY = 2 * 1024 * 1024
MAX_DEVICES = 8
MAX_SEQ = 2**63 - 1
DEVICE_ID = re.compile(r"[A-Za-z0-9_-]{1,64}")
PATH = "/v1/snapshots"
NAME_PATH = "/v1/task-name"
MAX_NAMES = 512  # Per device. Keep active rows first when dropping old aliases.
# Task-level incremental uploads, offered in the reply to an accepted snapshot.
DELTA = "RelayComb-Delta"
DELTA_FIELDS = {"device", "seq", "rows", "details", "base", "reuse", "deleted"}
# Ordered row patches, offered apart from the v1 delta so its offer stays byte-identical.
# A patch replaces "rows" with "order". Off: never offered and rejected as an unknown field.
ROWS = "RelayComb-Rows"
ROW_PATCHES = True
PATCH_FIELDS = DELTA_FIELDS - {"rows"} | {"order"}
HEX = re.compile("[0-9a-f]{64}")

# The empty device ID is reserved for the reader credential.
SCHEMA = """CREATE TABLE peers(
    device TEXT PRIMARY KEY, label TEXT NOT NULL, key_hash BLOB UNIQUE NOT NULL,
    seq INTEGER NOT NULL DEFAULT 0, digest BLOB, validator BLOB, packet BLOB
)"""
NAME_SCHEMA = """CREATE TABLE IF NOT EXISTS task_names(
    device TEXT NOT NULL, uid TEXT NOT NULL, name TEXT NOT NULL, UNIQUE(device,uid)
)"""


def encode(obj):
    return json.dumps(obj, ensure_ascii=False, separators=(",", ":"),
                      sort_keys=True, allow_nan=False).encode("utf-8")


def connect(path):
    # Missing files must not create a second, empty database during service.
    return sqlite3.connect(path.resolve().as_uri() + "?mode=rw", uri=True)


def exclusive(path):
    return os.fdopen(os.open(path, os.O_WRONLY | os.O_EXCL | os.O_CREAT, 0o600), "wb")


def issue(path, token, port, created, device=""):
    config = dict(url=f"http://127.0.0.1:{port}", token=token)
    if device:
        config["device"] = device
    with exclusive(path) as file:
        created.append(path)
        file.write(encode(config) + b"\n")
        file.flush()
        os.fsync(file.fileno())


def provision(root, device, label, port=PORT, *, init=False):
    """Create credentials once. Only a digest of each key is kept in SQLite."""
    if not DEVICE_ID.fullmatch(device) or not label.isprintable() or not 0 < len(label) <= 80:
        raise ValueError("Invalid device ID or label")
    root.mkdir(mode=0o700, parents=True, exist_ok=True)
    path = root / "server.sqlite3"
    created = []
    try:
        if init:
            exclusive(path).close()
            created.append(path)
        with closing(connect(path)) as db, db:
            db.execute("BEGIN IMMEDIATE")
            if init:
                db.execute(SCHEMA)
            if db.execute("SELECT COUNT(*) FROM peers WHERE device<>''").fetchone()[0] >= MAX_DEVICES:
                raise ValueError("Device limit reached")
            for name in (["", device] if init else [device]):
                token = secrets.token_urlsafe(32)
                db.execute("INSERT INTO peers(device,label,key_hash) VALUES (?,?,?)",
                           (name, label if name else "", sha256(token.encode()).digest()))
                out = root / (f"reporter-{name}.json" if name else "reader.json")
                issue(out, token, port, created, name)
    except Exception:
        for new in reversed(created):
            new.unlink(missing_ok=True)
        raise
    return [item for item in created if item != path]


def revoke_device(root, device):
    if not DEVICE_ID.fullmatch(device):
        raise ValueError("Invalid device ID")
    with closing(connect(root / "server.sqlite3")) as db, db:
        db.execute(NAME_SCHEMA)  # An older relay may not have been restarted yet.
        db.execute(fs_relay.SCHEMA)
        db.execute(fs_history.SCHEMA)
        db.execute("DELETE FROM task_history WHERE device=?", (device,))
        db.execute("DELETE FROM checkpoints WHERE substr(task,1,?)=?", (len(device)+6, 'sync.'+device+'.'))
        if not db.execute("DELETE FROM peers WHERE device=?", (device,)).rowcount:
            raise ValueError("Unknown device")
        db.execute("DELETE FROM task_names WHERE device=?", (device,))


def rotate_reader(root, port=PORT):
    # Files can have been copied to other machines. Invalidate the old key in
    # SQLite and export a distinct new credential without overwriting files.
    path = root / ("reader-" + secrets.token_hex(6) + ".json")
    token = secrets.token_urlsafe(32)
    created = []
    try:
        with closing(connect(root / "server.sqlite3")) as db, db:
            if not db.execute("UPDATE peers SET key_hash=? WHERE device=''",
                              (sha256(token.encode()).digest(),)).rowcount:
                raise ValueError("Initialize the server first")
            issue(path, token, port, created)
    except Exception:
        for item in created:
            item.unlink(missing_ok=True)
        raise
    return path


def require(condition):
    if not condition:
        raise ValueError("Invalid snapshot")


def fields(obj, names, *, integers=(), flags=(), optional=()):
    require(isinstance(obj, dict))
    allowed = set(names) | set(integers) | set(flags)
    require(allowed - set(optional) <= obj.keys() <= allowed)
    for name, value in obj.items():
        if name in integers:
            require(type(value) is int and 0 <= value <= MAX_SEQ)
        elif name in flags:
            require(type(value) is bool)
        else:
            require(isinstance(value, str) and len(value) <= names[name])


def validate(snapshot):
    """Only the graph fields may cross this boundary. Reject partial snapshots."""
    import fs_sync
    require(isinstance(snapshot, dict) and set(snapshot)-{"usage"} == {"device", "seq", "rows", "details"})
    require(fs_sync.valid_usage(snapshot.get("usage",[])))
    seq = snapshot["seq"]
    require(type(seq) is int and 1 <= seq <= MAX_SEQ)
    rows, details = snapshot["rows"], snapshot["details"]
    require(isinstance(rows, list) and len(rows) <= 128 and isinstance(details, dict))
    ids = set()
    for row in rows:
        if isinstance(row,dict) and 'ops' in row:
            from fs_ops import valid
            require(valid(row['ops']))
            row={k:v for k,v in row.items() if k!='ops'}
        fields(row, dict(id=256, runtime=16, project=4096, cwd=4096, title=4096, start=64, last=64),
               integers=("count",), flags=("active", "truncated"), optional=("truncated",))
        uid = row["id"]
        require(re.fullmatch(r"[A-Za-z0-9_.-]+", uid) and uid not in ids and uid in details)
        require(isinstance(row["runtime"],str) and row["runtime"] in fs_harness.NAMES)
        ids.add(uid)
        data = details[uid]
        require(isinstance(data, dict) and set(data) == {"nodes", "events"})
        nodes, events = data["nodes"], data["events"]
        require(isinstance(nodes, list) and 1 <= len(nodes) <= 1024)
        require(isinstance(events, list) and len(events) <= 8192)
        require(row["count"] == len(nodes) or (row.get("truncated") and row["count"] > len(nodes)))
        for node in nodes:
            fields(node, dict(path=4096, nick=4096, role=4096, model=4096, state=32, last=64, start=64, trace=16),
                   integers=("tools",), optional=("role","trace"))
            require(fs_harness.valid_trace(node))
            require(node["path"].startswith("/root/") or node["path"] == "/root")
        for event in events:
            fields(event, dict(time=64, kind=32, src=4096, dst=4096, text=4096),
                   integers=("context", "limit"), optional=("context", "limit"))
    require(ids == details.keys())


def unique_object(pairs):
    obj = dict(pairs)
    require(len(pairs) == len(obj))
    return obj


def inflate(raw, limit):
    """Decode exactly one complete gzip member into at most limit bytes."""
    # 16 + MAX_WBITS accepts the gzip wrapper only and verifies its CRC and length.
    decoder = zlib.decompressobj(wbits=16 + zlib.MAX_WBITS)
    try:
        # One byte beyond the limit separates an oversized stream from a full
        # one. Never call flush(): it has no output bound.
        data = decoder.decompress(raw, limit + 1)
    except zlib.error:
        raise ValueError("Invalid gzip body") from None
    if len(data) > limit:
        return 413, None
    # A truncated stream, bytes after the trailer or a second member.
    require(decoder.eof and not decoder.unused_data and not decoder.unconsumed_tail)
    return None, data


def order_shape(order):
    """Rows of a patch in order: a new row, a base position, or a [start, count] run."""
    require(isinstance(order, list) and len(order) <= 128)
    total = used = 0
    for item in order:
        if isinstance(item, dict):
            total += 1
            continue
        if type(item) is int:
            start, count = item, 1
        else:
            require(type(item) is list and len(item) == 2 and
                    type(item[0]) is int and type(item[1]) is int and item[1] >= 2)
            start, count = item
        require(start >= 0 and start + count <= 128)
        span = ((1 << count) - 1) << start
        require(not used & span)  # A base row is referenced at most once.
        used |= span
        total += count
    require(total <= 128)


def delta_shape(delta):
    """Envelope of an incremental upload. Its rows are complete and ordered, or an ordered patch."""
    names = set(delta) - {"usage"}
    patch = ROW_PATCHES and names == PATCH_FIELDS
    require(patch or names == DELTA_FIELDS)
    base, reuse, deleted = delta["base"], delta["reuse"], delta["deleted"]
    require(isinstance(base, dict) and set(base) == {"seq", "digest"})
    require(type(base["seq"]) is int and 1 <= base["seq"] <= MAX_SEQ)
    require(isinstance(base["digest"], str) and HEX.fullmatch(base["digest"]))
    if patch:
        order_shape(delta["order"])
    else:
        require(isinstance(delta["rows"], list) and len(delta["rows"]) <= 128)
    require(isinstance(delta["details"], dict))
    require(isinstance(reuse, dict) and len(reuse) <= 128 and
            all(isinstance(mark, str) and HEX.fullmatch(mark) for mark in reuse.values()))
    require(isinstance(deleted, list) and len(deleted) <= 128 and
            all(isinstance(uid, str) for uid in deleted) and len(set(deleted)) == len(deleted))
    present = reuse.keys() | delta["details"].keys()
    require(len(present) == len(reuse) + len(delta["details"]) and not present & set(deleted))


def rebuild(delta, packet):
    """The complete snapshot a delta names, or None if its manifest disagrees with the base."""
    stored = json.loads(packet)
    old = stored["details"]
    reuse, details = delta["reuse"], dict(delta["details"])
    # Every task of the base is reused, replaced or explicitly deleted.
    if not reuse.keys() <= old.keys() or set(delta["deleted"]) != old.keys() - reuse.keys() - details.keys():
        return None
    for uid, mark in reuse.items():
        if sha256(encode(old[uid])).hexdigest() != mark:
            return None
        details[uid] = old[uid]
    if "order" in delta:
        kept, rows = stored["rows"], []
        for item in delta["order"]:
            if isinstance(item, dict):
                rows.append(item)
                continue
            start, count = (item, 1) if type(item) is int else item
            if start + count > len(kept):
                return None  # Not a position of this base.
            rows.extend(kept[start:start + count])
    else:
        rows = delta["rows"]
    snapshot = dict(device=delta["device"], seq=delta["seq"], rows=rows, details=details)
    if "usage" in delta:
        snapshot["usage"] = delta["usage"]
    return snapshot


def accept(db, device, key, raw, history_days=0):
    """Store one upload. Returns the status, reply, complete snapshot and its digest.

    A delta is only a transfer coding. The sequence, digest, packet, history
    and push always see the reconstructed snapshot, as for a full upload."""
    snapshot = json.loads(raw.decode("utf-8"), object_pairs_hook=unique_object)
    if not isinstance(snapshot, dict) or snapshot.get("device") != device:
        return 403, {}, None, None
    delta = snapshot if "base" in snapshot else None
    if delta:
        delta_shape(delta)
    else:
        validate(snapshot)
        digest = sha256(encode(snapshot)).digest()
    # Serialize the read/compare/write to prevent concurrent requests rolling back a device.
    with db:
        db.execute("BEGIN IMMEDIATE")
        # The credential could have been revoked while reading the request.
        stored = db.execute("SELECT label,seq,digest FROM peers WHERE device=? AND key_hash=?",
                            (device, key)).fetchone()
        if not stored:
            return 401, {}, None, None
        label, saved, previous = stored
        if delta:
            # Only this device's last acknowledged snapshot can be a base. With
            # writers excluded it cannot change before the result is stored.
            base = delta["base"]
            if saved != base["seq"] or previous != bytes.fromhex(base["digest"]):
                return 412, {}, None, None
            snapshot = rebuild(delta, db.execute("SELECT packet FROM peers WHERE device=?",
                                                 (device,)).fetchone()[0])
            if snapshot is None:
                return 412, {}, None, None
            validate(snapshot)
            plain = encode(snapshot)
            if len(plain) > MAX_BODY:
                return 413, {}, None, None
            digest = sha256(plain).digest()
        seq = snapshot["seq"]
        if seq <= saved:
            same = seq == saved and previous == digest
            return (200 if same else 409), {"seq": saved}, snapshot, digest
        packet = encode(dict(snapshot, label=label, seen=int(time.time())))
        db.execute("UPDATE peers SET seq=?,digest=?,validator=?,packet=? WHERE device=?",
                   (seq, digest, sha256(packet).digest(), packet, device))
        fs_history.record(db,snapshot,history_days)
    return 200, {"seq": seq}, snapshot, digest


def publish(db, device, key, raw, history_days=0):
    return accept(db, device, key, raw, history_days)[:2]


def rename_task(db, key, raw):
    from fs_sync import task_name
    data = json.loads(raw.decode("utf-8"), object_pairs_hook=unique_object)
    require(isinstance(data, dict) and set(data) == {"id", "name"} and isinstance(data["id"], str))
    match = re.fullmatch(r"sync\.([A-Za-z0-9_-]{1,64})\.([A-Za-z0-9_.-]{1,256})", data["id"])
    require(match)
    device, uid = match.groups()
    name = task_name(data["name"])
    # Recheck the reader and task with writers excluded. The reporter packet,
    # digest, sequence and heartbeat must stay intact for idempotent retries.
    with db:
        db.execute("BEGIN IMMEDIATE")
        if not db.execute("SELECT 1 FROM peers WHERE device='' AND key_hash=?", (key,)).fetchone():
            return 401
        row = db.execute("SELECT packet FROM peers WHERE device=? AND seq>0", (device,)).fetchone()
        if not row:
            return 404
        active = tuple(json.loads(row[0])["details"])
        if uid not in active:
            return 404
        if name:
            db.execute("INSERT OR REPLACE INTO task_names(device,uid,name) VALUES (?,?,?)",
                       (device, uid, name))
            slots = ",".join("?" for _ in active)
            db.execute(f"""DELETE FROM task_names WHERE rowid IN (
                SELECT rowid FROM task_names WHERE device=?
                ORDER BY uid IN ({slots}) DESC, rowid DESC LIMIT -1 OFFSET ?)""",
                       (device, *active, MAX_NAMES))
        else:
            db.execute("DELETE FROM task_names WHERE device=? AND uid=?", (device, uid))
        db.execute("UPDATE peers SET validator=? WHERE device=?", (secrets.token_bytes(32), device))
    return 200


def project_names(packet, names, allow_renaming):
    if not names and not allow_renaming:
        return packet
    snapshot = json.loads(packet)
    for row in snapshot["rows"]:
        if allow_renaming:
            row["canRename"] = True
        if row["id"] in names:
            row.update(title=names[row["id"]], renamed=True)
    return encode(snapshot)


def read_all(db, key, previous, *, allow_renaming=False):
    # The tag and bodies must come from the same database snapshot. A cache hit
    # never deserializes packets. Release SQLite before writing to a slow client.
    with db:
        db.execute("BEGIN IMMEDIATE")
        if not db.execute("SELECT 1 FROM peers WHERE device='' AND key_hash=?", (key,)).fetchone():
            if not fs_pair.viewer(db, key, touch=True):
                return 401, None, None
            allow_renaming = False
        tag = '"' + sha256(bytes([allow_renaming]) + b"".join(d for d, in db.execute(
            "SELECT validator FROM peers WHERE seq>0 ORDER BY device"))).hexdigest() + '"'
        if tag == previous:
            return 304, None, tag
        packets = db.execute("SELECT device, packet FROM peers WHERE seq>0 ORDER BY device").fetchall()
        names = {}
        for device, uid, name in db.execute("SELECT device,uid,name FROM task_names"):
            names.setdefault(device, {})[uid] = name
    result = (project_names(packet, names.get(device, {}), allow_renaming) for device, packet in packets)
    return 200, b'{"devices":[' + b",".join(result) + b"]}", tag


class SyncServer(ThreadingHTTPServer):
    def __init__(self, database, port=PORT, web_origin=None, allow_renaming=False, allow_continuity=False, history_days=0):
        from fs_hosted import Hosted, external_origin
        origin = external_origin(web_origin)
        self.database = database
        if type(history_days) is not int or not 0<=history_days<=90:
            raise ValueError('History retention must be 0 to 90 days')
        self.history_days=history_days
        self.next_expiry=time.monotonic()+3600
        self.allow_continuity=allow_continuity
        self.allow_renaming = allow_renaming
        self.read_all = partial(read_all, allow_renaming=allow_renaming)
        with closing(connect(database)) as db:
            if db.execute("SELECT 1 FROM peers WHERE device=''").fetchone() is None:
                raise ValueError("Initialize the server first")
            db.execute(NAME_SCHEMA)
            fs_pair.schema(db)
            db.execute(fs_relay.SCHEMA)
            db.execute(fs_history.SCHEMA)
            db.execute("CREATE INDEX IF NOT EXISTS task_history_page ON task_history(activity DESC, task)")
            with db:fs_history.expire(db,time.time(),history_days)
        self.pairing = fs_pair.Pairing()
        self.slots = threading.BoundedSemaphore(8)
        self.lock = threading.Lock()
        self.requests = {}
        super().__init__(("127.0.0.1", port), Handler)
        self.web = Hosted(self.server_port, origin, partial(connect, database))

    def service_actions(self):
        if time.monotonic()<self.next_expiry:return
        self.next_expiry=time.monotonic()+3600
        try:
            with closing(connect(self.database)) as db, db:
                fs_history.expire(db,time.time())
                db.execute("DELETE FROM browser_sessions WHERE expires<=?", (int(time.time()),))
        except sqlite3.OperationalError:
            self.next_expiry=time.monotonic()+60

    def active(self, sid):
        key=self.web.session(sid)
        with closing(connect(self.database)) as db:
            return bool(key and fs_pair.reader(db,key))

    def server_close(self):
        if hasattr(self,'web'):self.web.push.close()
        super().server_close()

    def process_request(self, request, client_address):
        if not self.slots.acquire(blocking=False):
            self.shutdown_request(request)
            return
        try:
            super().process_request(request, client_address)
        except Exception:
            self.slots.release()
            raise

    def process_request_thread(self, request, client_address):
        try:
            super().process_request_thread(request, client_address)
        finally:
            self.slots.release()

    def allowed(self, device):
        with self.lock:
            now = time.monotonic()
            start, count = self.requests.get(device, (now, 0))
            if now - start >= 1:
                start, count = now, 0
            self.requests[device] = (start, count + 1)
            return count < (64 if device in ("web:read","pair:read","pair:api") else 8 if device else 16)


class Handler(BaseHTTPRequestHandler):
    timeout = 6

    def log_message(self, *args):
        pass

    def reply(self, status, body=None, etag=None, *, headers=()):
        if isinstance(body, dict):
            body = encode(body)
        self.send_response(status)
        self.send_header("Cache-Control", "private, no-store")
        for name, value in headers:
            self.send_header(name, value)
        if etag:
            self.send_header("ETag", etag)
        if status != 304:
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body or b"")))
        self.end_headers()
        if body:
            self.wfile.write(body)

    def content_coding(self):
        """Return None for an unknown, repeated or chained content coding."""
        values = self.headers.get_all("Content-Encoding")
        if values is None:
            return "identity"  # Reporters that predate compression send no header.
        coding = values[0].strip().lower() if len(values) == 1 else ""
        return coding if coding in ("identity", "gzip") else None

    def json_body(self, limit, gzip=False):
        """Read one bounded JSON body. Callers authenticate and rate limit first."""
        if len(self.headers.get_all("Content-Type", [])) != 1 or self.headers.get_content_type() != "application/json":
            return 415, None
        coding = self.content_coding()
        if coding is None or (coding == "gzip" and not gzip):
            return 415, None
        lengths = self.headers.get_all("Content-Length", [])
        if len(lengths) != 1 or not re.fullmatch("[0-9]{1,12}", lengths[0]):
            return 411, None
        size = int(lengths[0])
        if size > limit:
            return 413, None
        raw = self.rfile.read(size)
        require(len(raw) == size)
        # The same limit applies to the bytes on the wire and to the decoded JSON.
        return inflate(raw, limit) if coding == "gzip" else (None, raw)

    def rename(self, db, key):
        if not self.server.allow_renaming:
            return 403
        if not key:
            return 401
        if not self.server.allowed("task:rename"):
            return 429
        error, raw = self.json_body(4096)
        return error or rename_task(db, key, raw)

    def serve(self):
        # Only a trusted reverse proxy may reach this loopback process. Keep
        # insecure requests away from the sign-in form and the API.
        if self.server.web.secure and self.headers.get_all("X-Forwarded-Proto", ["https"]) != ["https"]:
            if self.command == "GET" and self.path == "/" and self.headers.get_all("Host", []) == [self.server.web.host]:
                return self.server.web.reply(self, 308, location=self.server.web.origin + "/")
            return self.reply(403)
        if self.path.startswith(("/v1/pair/", "/pair/")):
            return fs_pair.handle(self, connect, unique_object)
        if self.path == '/v1/health' and self.command=='GET':
            if self.headers.get_all('Host',[]) != [self.server.web.host] or 'Origin' in self.headers:
                return self.reply(403)
            with closing(connect(self.server.database)) as db:
                pairing=bool(db.execute("SELECT 1 FROM pairing_owner WHERE id=1").fetchone())
            return self.reply(200,dict(product="RelayComb",version="5.9.0",pairing=pairing))
        history = self.path.partition('?')[0] == '/v1/history'
        if not history and self.path not in (PATH, NAME_PATH, '/v1/continuity'):
            return self.server.web.route(self, connect, self.server.read_all)
        if "Origin" in self.headers or "Transfer-Encoding" in self.headers:
            return self.reply(403)
        auth = self.headers.get_all("Authorization", [])
        if len(auth) != 1 or not re.fullmatch(r"Bearer [A-Za-z0-9_-]{43}", auth[0]):
            return self.reply(401)
        writing = self.command == "POST"
        with closing(connect(self.server.database)) as db:
            key = sha256(auth[0][7:].encode()).digest()
            account = db.execute("SELECT device FROM peers WHERE key_hash=?", (key,)).fetchone()
            if history:
                if writing:return self.reply(405)
                return self.reply(*fs_history.read(self,db,key,self.path.partition('?')[2]))
            if self.path=='/v1/continuity':
                return self.reply(*fs_relay.serve(self,db,key,writing))
            if not account and self.path == PATH and not writing and fs_pair.viewer(db, key):
                if not self.server.allowed("pair:read"):
                    return self.reply(429)
                return self.reply(*self.server.read_all(db, key, self.headers.get("If-None-Match")))
            if not account:
                return self.reply(401)
            device = account[0]
            if self.path == NAME_PATH:
                if device or not writing:
                    return self.reply(403)
                return self.reply(self.rename(db, key), {})
            if bool(device) != writing:
                return self.reply(403)
            if not self.server.allowed(device):
                return self.reply(429)
            if not writing:
                return self.reply(*self.server.read_all(db, key, self.headers.get("If-None-Match")))
            # Only snapshot uploads may be compressed. raw is always the plain
            # JSON, so the digest, sequence, push and history ignore the coding.
            error, raw = self.json_body(MAX_BODY, gzip=True)
            if error:
                return self.reply(error)
            # A delta is rebuilt from this device's stored snapshot. Push gets the
            # complete result, never the partial request body.
            status,result,snapshot,digest=accept(db, device, key, raw, self.server.history_days)
            if status!=200:
                return self.reply(status,result)
            if self.server.web.push.enabled:
                self.server.web.push.updated(device,snapshot,self.server.active)
            # Advertise only to a reporter whose upload was accepted. Older reporters
            # ignore both. The digest names the exact base a later delta may reuse.
            # Row patches are a separate offer, bound to that same base.
            return self.reply(status,result,headers=(("Accept-Encoding","gzip"),
                                                     (DELTA,"1;base="+digest.hex()))+
                              (((ROWS,"1"),) if ROW_PATCHES else ()))

    def do_GET(self):
        try:
            self.serve()
        except (ValueError, RecursionError, OverflowError):
            self.reply(400)
        except sqlite3.Error:
            self.reply(503)
        except OSError:
            self.close_connection = True

    do_POST = do_GET


def main(argv=None):
    cli = argparse.ArgumentParser(prog="relaycomb server")
    commands = cli.add_subparsers(dest="command", required=True)
    for action in ("init", "add-device", "serve", "rotate-reader", "revoke-device"):
        sub = commands.add_parser(action)
        if action == "serve":
            sub.add_argument("--history-days",type=int,default=0,help="Keep task metrics for 1-90 days, 0 disables history")
            sub.add_argument("--web-origin", help="HTTPS origin, requires trusted reverse proxy")
            sub.add_argument("--allow-continuity",action="store_true",help="Share explicit read markers and stars among authorized viewers")
            sub.add_argument("--allow-renaming", action="store_true",
                             help="Allow the legacy shared reader to change shared task display names")
        if action != "revoke-device":
            sub.add_argument("--port", type=int, default=PORT)
        if action in ("init", "add-device", "revoke-device"):
            sub.add_argument("--device", required=True, help="Device ID: letters, digits, dash or underscore")
        if action in ("init", "add-device"):
            sub.add_argument("--label")
    owner = commands.add_parser("pairing-owner", help="Issue or rotate device management access")
    owner.add_argument("--web-origin", required=True)
    args = cli.parse_args(argv)
    if not 1 <= getattr(args, "port", PORT) <= 65535:
        cli.error("Port must be between 1 and 65535")
    root = Path(os.environ.get("RELAYCOMB_CONFIG_DIR") or Path.home() / ".config/relaycomb")
    try:
        if args.command == "pairing-owner":
            from fs_hosted import external_origin
            origin = external_origin(args.web_origin)
            if not origin:
                cli.error("Provide your public HTTPS origin")
            with closing(connect(root / "server.sqlite3")) as db:
                print("Management credential:", fs_pair.issue_owner(db, root, origin))
            return
        if args.command == "revoke-device":
            revoke_device(root, args.device)
            print("Removed access and snapshot for", args.device)
            return
        if args.command == "rotate-reader":
            print("Previous reader key invalidated. Created", rotate_reader(root, args.port))
            return
        if args.command != "serve":
            for path in provision(root, args.device, args.label or args.device, args.port,
                                  init=args.command == "init"):
                print("Created", path)
            return
        with SyncServer(root / "server.sqlite3", args.port, args.web_origin, args.allow_renaming, args.allow_continuity, args.history_days) as server:
            print(f"RelayComb Web {server.web.origin}/", flush=True)
            server.serve_forever()
    except KeyboardInterrupt:
        return
    except FileExistsError:
        cli.error("Configuration already exists. No credentials were replaced.")
    except (ValueError, OSError, sqlite3.Error) as error:
        cli.error(str(error))


if __name__ == "__main__":
    main()
