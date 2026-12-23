"""Opt-in, bounded history of task measurements. No event text or network I/O."""
import base64
from collections import OrderedDict
from hashlib import sha256
import json
import re
import time

from monitor import instant, issue_paths

CAP = 512
PAGE_LIMIT = 50
SCHEMA = """CREATE TABLE IF NOT EXISTS task_history(
    device TEXT NOT NULL, task TEXT NOT NULL, activity INTEGER NOT NULL,
    expires INTEGER NOT NULL, summary TEXT NOT NULL, PRIMARY KEY(device,task))"""


def token(*parts):
    return sha256(json.dumps(parts, separators=(',', ':')).encode()).hexdigest()[:32]


def expire(db, now, days=0):
    if days:
        db.execute("UPDATE task_history SET expires=activity+? WHERE expires>activity+?",
                   (days*86400, days*86400))
    db.execute("DELETE FROM task_history WHERE expires<=?", (int(now),))


def record(db, snapshot, days):
    # Called inside the same write transaction as an accepted sequence.
    if not days:return
    device=snapshot['device']
    now=int(time.time())
    for row in snapshot['rows']:
        end,start=instant(row['last']),instant(row['start'])
        if end is None or not now-days*86400<end<=now+300:continue
        data=snapshot['details'][row['id']]
        flags=issue_paths(data['nodes'],data['events'])
        ops=row.get('ops',{})
        metrics={k:ops[k] for k in ('cost','currency','partialCost','category','outcome') if k in ops}
        # Partial prices cannot be used for forecasts even after the source row rolls off.
        summary=dict(runtime=row['runtime'],project=token(row['project']),ops=metrics,
                     last=int(end*1000),start=int(start*1000) if start is not None and start<=end else None,
                     active=row['active'],partial=bool(row.get('truncated')),
                     failed=bool(flags.keys() & {'失败','中断'}),waiting='等待确认' in flags,
                     calls=sum(e['kind']=='调用' for e in data['events']))
        uid=token(device,row['id'])
        db.execute("""INSERT INTO task_history VALUES(?,?,?,?,?)
          ON CONFLICT(device,task) DO UPDATE SET activity=excluded.activity,
          expires=excluded.expires,summary=excluded.summary
          WHERE task_history.summary!=excluded.summary OR task_history.expires!=excluded.expires""",
          (device,uid,int(end),int(end)+days*86400,json.dumps(summary,sort_keys=True,separators=(',',':'))))
    db.execute("""DELETE FROM task_history WHERE rowid IN
      (SELECT rowid FROM task_history WHERE device=? ORDER BY activity DESC,rowid DESC LIMIT -1 OFFSET ?)""",
      (device,CAP))


def encode_cursor(activity, task):
    # Only the ordering keys. No device name, live ID, project or reader key.
    raw = activity.to_bytes(8, "big") + bytes.fromhex(task)
    return base64.urlsafe_b64encode(raw).decode("ascii")


def decode_cursor(cursor):
    if not isinstance(cursor, str) or not re.fullmatch(r"[A-Za-z0-9_-]{32}", cursor):
        raise ValueError("Invalid history cursor")
    raw = base64.urlsafe_b64decode(cursor)
    activity = int.from_bytes(raw[:8], "big")
    if not 0 < activity <= 253402300799:  # Last representable UTC second in year 9999.
        raise ValueError("Invalid history activity")
    return activity, raw[8:].hex()


def parse_query(query=""):
    """Accept just the unescaped URL-safe history fields. Empty means legacy."""
    if query == "":
        return None, None
    if not isinstance(query, str) or len(query) > 64:
        raise ValueError("Invalid history query")
    fields = {}
    for part in query.split("&"):
        name, _, value = part.partition("=")
        if name not in ("limit", "cursor") or name in fields or not value:
            raise ValueError("Invalid history field")
        fields[name] = value
    limit = fields.get("limit", "")
    if not re.fullmatch(r"[1-9][0-9]?", limit) or int(limit) > PAGE_LIMIT:
        raise ValueError("Invalid history limit")
    return int(limit), decode_cursor(fields["cursor"]) if "cursor" in fields else None


def normalize_query(query):
    """Rebuild a safe query for the local reader's upstream request."""
    limit, cursor = parse_query(query)
    if limit is None:
        return ""
    return f"limit={limit}" + ("&cursor=" + encode_cursor(*cursor) if cursor else "")


def live_links(db, device, cache):
    """Reuse only the current ID map, never task contents or reader access.

    The calling transaction serializes cache updates. Bind the cache to this
    server and the accepted packet digest, including across re-provisioning.
    """
    peer = db.execute("SELECT digest FROM peers WHERE device=? AND seq>0", (device,)).fetchone()
    if not peer:
        cache.pop(device, None)
        return {}
    digest = peer[0]
    entry = cache.get(device)
    if digest and entry and entry[0] == digest:
        cache.move_to_end(device)
        return entry[1]
    packet, = db.execute("SELECT packet FROM peers WHERE device=?", (device,)).fetchone()
    links = {token(device, r["id"]): "sync." + device + "." + r["id"]
             for r in json.loads(packet)["rows"]}
    if digest:
        cache[device] = digest, links
        if len(cache) > 8:
            cache.popitem(last=False)
    return links


def read(req, db, key, query=""):
    import fs_pair
    days = req.server.history_days
    if not days:
        return 404, {}
    if not req.server.allowed("web:read"):
        return 429, {}
    with db:
        db.execute("BEGIN IMMEDIATE")
        if not key or not fs_pair.reader(db, key):
            return 401, {}
        try:
            limit, cursor = parse_query(query)
        except ValueError:
            return 400, {}
        expire(db, int(time.time()), days)
        sql = "SELECT activity,task,device,summary FROM task_history"
        args = ()
        if cursor:
            sql += " WHERE activity<? OR (activity=? AND task>?)"
            args = (cursor[0], *cursor)
        sql += " ORDER BY activity DESC,task"
        if limit:
            # Read only one extra row to distinguish a full last page.
            sql += " LIMIT ?"
            args += (limit + 1,)
        page = db.execute(sql, args).fetchall()
        result = dict(days=days, limitPerDevice=CAP, samples=[])
        if limit:
            result["nextCursor"] = encode_cursor(*page[limit-1][:2]) if len(page) > limit else None
            page = page[:limit]

        # Only current tasks may link back to a named project or live view.
        if not hasattr(req.server, "history_links"):
            req.server.history_links = OrderedDict()
        current = {}
        for device in {row[2] for row in page}:
            current.update(live_links(db, device, req.server.history_links))
        for _, uid, _, raw in page:
            item = json.loads(raw)
            item.update(key=uid, live=current.get(uid))
            result["samples"].append(item)
    return 200, result
