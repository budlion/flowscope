"""Opt-in, bounded history of task measurements. No event text or network I/O."""
from hashlib import sha256
import json
import time

from monitor import instant, issue_paths

CAP = 512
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


def read(req, db, key):
    import fs_pair
    days=req.server.history_days
    if not days:return 404,{}
    if not req.server.allowed("web:read"):return 429,{}
    with db:
        db.execute("BEGIN IMMEDIATE")
        if not key or not fs_pair.reader(db,key):return 401,{}
        now=int(time.time())
        expire(db,now,days)
        # Only current tasks may link back to a named project or live view.
        current={}
        for device,packet in db.execute("SELECT device,packet FROM peers WHERE seq>0"):
            for row in json.loads(packet)['rows']:
                current[token(device,row['id'])]='sync.'+device+'.'+row['id']
        samples=[]
        for uid,raw in db.execute("SELECT task,summary FROM task_history ORDER BY activity DESC,task"):
            item=json.loads(raw)
            item.update(key=uid,live=current.get(uid))
            samples.append(item)
    return 200,dict(days=days,limitPerDevice=CAP,samples=samples)
