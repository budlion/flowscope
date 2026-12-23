"""Local operator grants one reader per viewer. Pending invites die on restart."""
from contextlib import closing
from dataclasses import dataclass
from hashlib import sha256
import json
import os
import re
import secrets
import threading
import time

LIFE = 120
WEB_LIFE = 1800
TRUST_LIFE = 30 * 86400
MAX_READERS = 64


def digest(value):
    return sha256(value.encode("ascii")).digest()


def schema(db):
    db.execute("""CREATE TABLE IF NOT EXISTS browser_sessions(
        sid_hash BLOB PRIMARY KEY, key_hash BLOB NOT NULL, origin TEXT NOT NULL, expires INTEGER NOT NULL)""")
    db.execute("CREATE TABLE IF NOT EXISTS pairing_owner(id INTEGER PRIMARY KEY CHECK(id=1), key_hash BLOB UNIQUE)")
    db.execute("""CREATE TABLE IF NOT EXISTS viewers(
        id TEXT PRIMARY KEY, label TEXT NOT NULL, key_hash BLOB UNIQUE NOT NULL,
        created INTEGER NOT NULL, seen INTEGER NOT NULL, expires INTEGER NOT NULL)""")


def issue_owner(db, root, origin):
    """Separate power from the existing shared reader. Explicit server-side operation."""
    schema(db)
    key = secrets.token_urlsafe(32)
    output = root / ("owner-" + secrets.token_hex(6) + ".json")
    with os.fdopen(os.open(output, os.O_WRONLY | os.O_EXCL | os.O_CREAT, 0o600), "w") as f:
        try:
            json.dump(dict(origin=origin, managementKey=key), f)
            f.flush()
            os.fsync(f.fileno())
            with db:
                db.execute("INSERT OR REPLACE INTO pairing_owner VALUES(1, ?)", (digest(key),))
        except BaseException:
            output.unlink(missing_ok=True)
            raise
    return output


def viewer(db, key, touch=False):
    now = int(time.time())
    row = db.execute("SELECT id, seen FROM viewers WHERE key_hash=? AND (expires=0 OR expires>?)",
                     (key, now)).fetchone()
    if row and touch and now - row[1] >= 30:
        db.execute("UPDATE viewers SET seen=? WHERE id=?", (now, row[0]))
    return row is not None


def reader(db, key, touch=False):
    return bool(db.execute("SELECT 1 FROM peers WHERE device='' AND key_hash=?", (key,)).fetchone()
                or viewer(db, key, touch))


@dataclass
class Invite:
    owner: bytes
    deadline: float
    label: str = ""
    ticket: bytes = b""
    check: str = ""
    web: bool = False
    trusted: bool = False
    approved: bool = False


class Pairing:
    def __init__(self):
        self.lock = threading.Lock()
        self.pending = {}
        self.failures = []

    def run(self, db, action, payload, owner=None, *, web=False):
        if not isinstance(payload, dict) or any(type(v) is not str for v in payload.values()):
            return 400, {}
        with self.lock, db:
            now = time.monotonic()
            # Check the owner again on every request, including redemption after rotation.
            db.execute("BEGIN IMMEDIATE")
            row = db.execute("SELECT key_hash FROM pairing_owner WHERE id=1").fetchone()
            if not row:
                return 403, {}
            self.pending = {code: item for code, item in self.pending.items()
                            if item.deadline > now and item.owner == row[0]}
            if action == "claim":
                self.failures = [t for t in self.failures if t > now-60]
                if len(self.failures) >= 8:
                    return 429, {}
                code = payload.get("code", "")
                label = payload.get("name", "").strip()
                if not 1 <= len(label) <= 48 or not label.isprintable():
                    return 400, {}
                item = self.pending.get(code)
                if not item or item.ticket:
                    self.failures.append(now)
                    return 410, {}
                ticket = secrets.token_urlsafe(32)
                item.label, item.ticket, item.web = label, digest(ticket), web
                item.trusted = web and payload.get("remember") == "yes"
                if item.trusted:
                    item.label = label[:40] + " · 30 天"
                item.check = f"{secrets.randbelow(1_000_000):06d}"
                return 200, dict(ticket=ticket, check=item.check, seconds=int(item.deadline-now))
            if action == "redeem":
                ticket = payload.get("ticket", "")
                if not re.fullmatch("[A-Za-z0-9_-]{43}", ticket):
                    return 400, {}
                key = digest(ticket)
                for code, item in self.pending.items():
                    if item.web == web and secrets.compare_digest(key, item.ticket):
                        if not item.approved:
                            return 202, {}
                        stamp = int(time.time())
                        db.execute("DELETE FROM viewers WHERE expires>0 AND expires<=?", (stamp,))
                        if db.execute("SELECT COUNT(*) FROM viewers").fetchone()[0] >= MAX_READERS:
                            return 409, {}
                        token = secrets.token_urlsafe(32)
                        device = secrets.token_hex(12)
                        lifetime = TRUST_LIFE if item.trusted else WEB_LIFE
                        db.execute("INSERT INTO viewers VALUES(?,?,?,?,?,?)",
                                   (device, item.label, digest(token), stamp, stamp, stamp+lifetime if web else 0))
                        del self.pending[code]
                        result = dict(token=token, id=device)
                        if item.trusted:
                            result["trusted"] = True
                        return 200, result
                return 410, {}
            if web or not owner or not secrets.compare_digest(row[0], owner):
                return 403, {}
            if action == "devices":
                stamp = int(time.time())
                devices = [dict(id=i, name=name, seen=seen, web=bool(expiry))
                           for i, name, seen, expiry in db.execute(
                               "SELECT id,label,seen,expires FROM viewers WHERE expires=0 OR expires>? ORDER BY created DESC", (stamp,))]
                return 200, dict(devices=devices)
            if action == "revoke":
                db.execute("DELETE FROM browser_sessions WHERE key_hash IN (SELECT key_hash FROM viewers WHERE id=?)",
                           (payload.get("id"),))
                db.execute("DELETE FROM viewers WHERE id=?", (payload.get("id"),))
                return 200, {}
            if action == "create":
                if len(self.pending) >= 8:
                    return 429, {}
                code = f"{secrets.randbelow(100_000_000):08d}"
                while code in self.pending:
                    code = f"{secrets.randbelow(100_000_000):08d}"
                self.pending[code] = Invite(owner, now+LIFE)
                return 200, dict(code=code, seconds=LIFE)
            code = payload.get("code")
            item = self.pending.get(code)
            if not item:
                return 410, {}
            if action == "cancel":
                del self.pending[code]
                return 200, {}
            if action == "watch":
                return 200, dict(name=item.label, check=item.check, seconds=int(item.deadline-now), web=item.web)
            if action == "approve" and item.ticket and item.check == payload.get("check"):
                item.approved = True
                return 200, {}
            return 400, {}


def handle(req, connect, unique):
    h, relay = req.headers, req.server
    site = relay.web
    if (req.command != "POST" or "Transfer-Encoding" in h or
            h.get_all("Host", []) != [site.host]):
        return req.reply(403)
    action = req.path.rsplit("/", 1)[-1]
    web = req.path.startswith("/pair/")
    owner = None
    if web:
        if (action not in ("claim","redeem") or h.get_all("Origin",[]) != [site.origin] or
                h.get_all("X-RelayComb",[]) != ["pair"] or
                h.get("Sec-Fetch-Site","none") not in ("same-origin","none")):
            return req.reply(403)
    elif "Origin" in h:
        return req.reply(403)
    elif action not in ("claim", "redeem"):
        auth = h.get_all("Authorization", [])
        if len(auth) != 1 or not re.fullmatch(r"Bearer [A-Za-z0-9_-]{43}", auth[0]):
            return req.reply(401)
        owner = digest(auth[0][7:])
    if not relay.allowed("pair:claim" if action == "claim" else "pair:api"):
        return req.reply(429)
    error, raw = req.json_body(1024)
    if error:
        return req.reply(error)
    data = json.loads(raw.decode("utf-8"), object_pairs_hook=unique)
    if isinstance(data, dict) and "remember" in data and (
            not web or action != "claim" or not site.secure or data["remember"] != "yes"):
        return req.reply(400)
    with closing(connect(relay.database)) as db:
        status, result = relay.pairing.run(db, action, data, owner, web=web)
    if web and status == 200 and action == "redeem":
        remember = result.get("trusted", False)
        sid = site.session("", login=digest(result["token"]), remember=remember)
        return site.reply(req, 200, b"{}", cookie=sid, remember=remember)
    return req.reply(status, result)
