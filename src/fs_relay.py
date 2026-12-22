"""Optional shared viewer checkpoints. Keep only bounded, currently reported identifiers."""
import json
import time

import fs_pair

SCHEMA = """CREATE TABLE IF NOT EXISTS checkpoints(
    task TEXT PRIMARY KEY, stamp INTEGER NOT NULL, watched INTEGER NOT NULL,
    seen INTEGER NOT NULL, node TEXT NOT NULL, position INTEGER NOT NULL)"""


def checkpoints(db, key, update=None):
    # Serialize validation with revocation, reporter writes and simultaneous edits.
    with db:
        db.execute("BEGIN IMMEDIATE")
        if not key or not fs_pair.reader(db,key):
            return 401, {}
        current = {}
        for device, packet in db.execute("SELECT device,packet FROM peers WHERE seq>0"):
            for uid, info in json.loads(packet)['details'].items():
                current[f"sync.{device}.{uid}"]=info
        if update is not None:
            if not isinstance(update,dict) or not isinstance(update.get("id"),str):
                return 400, {}
            uid=update['id']
            if uid not in current:
                return 404, {}
            previous=db.execute("SELECT watched,seen,node,position FROM checkpoints WHERE task=?",(uid,)).fetchone()
            watched,seen,node,pos=previous or (False,0,"",-1)
            now=int(time.time()*1000)
            if set(update)=={'id','watch'} and type(update['watch']) is bool:
                watched=update['watch']
            elif set(update) in ({'id','node','position'},{'id','node','position','at'}):
                node,pos=update['node'],update['position']
                if (not isinstance(node,str) or len(node)>512 or
                        (node and not any(n['path']==node for n in current[uid]['nodes'])) or
                        type(pos) is not int or not -1<=pos<len(current[uid]['events'])):
                    return 400, {}
                # Save an event timestamp rather than an unstable rolling array index.
                if pos>=0:
                    from monitor import instant
                    event=current[uid]['events'][pos]
                    if 'at' in update and update['at']!=event['time']:return 409, {}
                    stamp=instant(event['time'])
                    if stamp is None or not 0<=stamp<10**11:return 400, {}
                    pos=int(stamp*1000)
                seen=now
            elif set(update)=={'id','forget'} and update['forget'] is True:
                db.execute('DELETE FROM checkpoints WHERE task=?',(uid,))
                watched=seen=False
            else:
                return 400, {}
            if seen or watched:
                db.execute('INSERT OR REPLACE INTO checkpoints VALUES (?,?,?,?,?,?)',
                           (uid,now,watched,seen,node,pos))
            else:
                db.execute('DELETE FROM checkpoints WHERE task=?',(uid,))
            db.execute('DELETE FROM checkpoints WHERE rowid IN (SELECT rowid FROM checkpoints ORDER BY stamp DESC,rowid DESC LIMIT -1 OFFSET 256)')
        rows=db.execute('SELECT task,stamp,watched,seen,node,position FROM checkpoints ORDER BY stamp DESC,rowid DESC')
        return 200, dict(shared=True, items=[dict(id=k,stamp=t,watch=bool(w),seen=s,node=n,position=p)
                         for k,t,w,s,n,p in rows if k in current])


def serve(req, db, key, write):
    if not req.server.allow_continuity:return 404, {}
    if not req.server.allowed("web:read"):return 429, {}
    data=None
    if write:
        status,raw=req.json_body(2048)
        if status:return status, {}
        data=json.loads(raw.decode())
        if not isinstance(data,dict):return 400, {}
    return checkpoints(db,key,data)
