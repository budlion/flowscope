import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch
from urllib.parse import urlencode

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/"src"))
import fs_engineering as engineer
import fs_ops
import fs_sync
import fs_server
from test_fs_server import sample
import test_pairing


class SharedState(unittest.TestCase):
    setUp=test_pairing.PairingJourney.setUp
    call=test_pairing.PairingJourney.call
    rotate=test_pairing.PairingJourney.rotate
    start=test_pairing.PairingJourney.start

    def test_health_and_shared_markers(self):
        import http.client
        conn=http.client.HTTPConnection(*self.server.server_address,timeout=3)
        conn.request("GET","/v1/health")
        r=conn.getresponse()
        self.assertEqual(json.loads(r.read()),dict(product="RelayComb",version="5.3.0",pairing=True))
        conn.close()
        path="/v1/continuity"
        self.assertEqual(self.call(path,None,self.reader)[0],404)
        self.server.allow_continuity=True
        self.assertEqual(self.call("/v1/snapshots",sample("test"),self.writer)[0],200)
        key="sync.test.sample_a"
        marker=dict(id=key,node="/root",position=0)
        for token in [None,self.writer,self.owner]:
            self.assertEqual(self.call(path,marker,token)[0],401)
        self.assertEqual(self.call(path,marker,self.reader,Origin=self.origin)[0],403)
        for invalid in [dict(marker,position=1),dict(marker,position=True),dict(marker,node="PRIVATE"),
                        dict(marker,text="PRIVATE"),dict(id=key,watch=1)]:
            self.assertEqual(self.call(path,invalid,self.reader)[0],400)
        self.assertEqual(self.call(path,dict(marker,id="sync.test.missing"),self.reader)[0],404)
        self.assertEqual(self.call(path,dict(marker,at="obsolete"),self.reader)[0],409)
        self.assertEqual(self.call(path,marker,self.reader)[0],200)
        config=dict(url=self.origin,token=self.reader)
        code,info,_=fs_sync.exchange(config,rename=dict(id=key,watch=True),continuity=True)
        self.assertEqual(code,200)
        self.assertTrue(info['items'][0]['watch'])
        self.assertGreater(info['items'][0]['position'],1_000_000)
        _,_,h=self.call("/login",urlencode({"token":self.reader}),Origin=self.origin)
        headers={'Cookie':h['Set-Cookie'].split(';')[0],'Origin':self.origin,'X-RelayComb':'operations'}
        self.assertEqual(json.loads(self.call('/view/operations',**headers)[1]),info)
        self.assertEqual(self.call('/view/continuity',marker,Cookie=headers['Cookie'],Origin=self.origin)[0],403)
        self.assertEqual(self.call('/view/continuity',dict(id=key,forget=True),**headers)[0],200)
        self.assertEqual(fs_sync.exchange(config,continuity=True)[1]['items'],[])

    def test_private_history_retention_and_access(self):
        import time, fs_history
        from contextlib import closing
        from datetime import datetime, timezone
        path='/v1/history'
        config=dict(url=self.origin,token=self.reader)
        packet=sample('test')
        row=packet['rows'][0]
        row.update(title='PRIVATE',project='PRIVATE',start=datetime.now(timezone.utc).isoformat(),
                   last=datetime.now(timezone.utc).isoformat(),ops={'cost':3,'currency':'USD'})
        packet['details'][row['id']]['events'][0]['text']='PRIVATE'
        self.assertEqual(self.call('/v1/snapshots',packet,self.writer)[0],200)
        self.assertEqual(fs_sync.exchange(config,history=True)[0],404)
        self.server.history_days=7
        self.assertEqual(fs_sync.exchange(config,history=True)[1]['samples'],[])
        for token in (None,self.writer,self.owner):
            self.assertEqual(self.call(path,None,token)[0],401)
        for seq in [2,2,3]:
            packet.update(seq=seq)
            self.assertEqual(self.call('/v1/snapshots',packet,self.writer)[0],200)
        code,info,_=fs_sync.exchange(config,history=True)
        self.assertEqual(code,200)
        self.assertNotIn('PRIVATE',json.dumps(info))
        record,=info['samples']
        paged=fs_sync.exchange(config,history=True,history_query='limit=1')
        self.assertEqual(paged[:2],(200,dict(info,nextCursor=None)))
        self.assertEqual(self.call(path+'?limit=0',None,self.reader)[0],400)
        self.assertEqual(self.call(path+'?limit=1',None,self.writer)[0],401)
        self.assertEqual(self.call(path+'?limit=1',{},self.reader)[0],405)
        with self.assertRaises(ValueError):
            fs_sync.exchange(config,history=True,history_query='limit=1&other=bad')
        self.assertEqual(record['live'],'sync.test.sample_a')
        self.assertEqual(record['ops']['cost'],3)
        self.assertEqual(self.call(path,{},self.reader)[0],405)
        _,_,h=self.call('/login',urlencode({'token':self.reader}),Origin=self.origin)
        headers={'Cookie':h['Set-Cookie'].split(';')[0],'Origin':self.origin}
        self.assertEqual(self.call('/view/history',**headers)[0],403)
        headers['X-RelayComb']='operations'
        self.assertEqual(json.loads(self.call('/view/history',**headers)[1]),info)
        packet.update(seq=4,rows=[],details={})
        self.assertEqual(self.call('/v1/snapshots',packet,self.writer)[0],200)
        archived,=fs_sync.exchange(config,history=True)[1]['samples']
        self.assertIsNone(archived['live'])
        self.assertNotIn('sample_a',json.dumps(archived))
        with closing(fs_server.connect(self.db)) as db,db:
            fs_history.expire(db,time.time()+8*86400)
        self.assertEqual(fs_sync.exchange(config,history=True)[1]['samples'],[])
        with closing(fs_server.connect(self.db)) as db,db,patch.object(fs_history,'CAP',2):
            for i in range(3):
                p=sample('test')
                r=p['rows'][0]
                uid=r['id']+str(i)
                p['details'][uid]=p['details'].pop(r['id'])
                r.update(id=uid,last=row['last'])
                fs_history.record(db,p,7)
        self.assertEqual(len(fs_sync.exchange(config,history=True)[1]['samples']),2)
        fs_server.revoke_device(self.root,'test')
        self.assertEqual(fs_sync.exchange(config,history=True)[1]['samples'],[])

    def test_data_validation(self):
        packet=sample("test")
        row=packet["rows"][0]
        for v in [dict(cost=float('nan'),currency="USD"),dict(secret="test"),dict(retries=True),
                  dict(github={"other":1}),dict(resources={"path":"private"}),dict(passed=2,total=1)]:
            row["ops"]=v
            with self.assertRaises(ValueError):fs_server.validate(packet)
        row["ops"]=dict(cost=.3,currency="USD",category="build",outcome="accepted")
        self.assertEqual(self.call("/v1/snapshots",packet,self.writer)[0],200)
        code,raw,_=self.call("/v1/snapshots",auth=self.reader)
        self.assertEqual(fs_sync.decode(json.loads(raw),"all")['test'][3][0]['ops'],row['ops'])


class Workspace(unittest.TestCase):
    def test_explicit_git_capture_and_evidence(self):
        with tempfile.TemporaryDirectory() as td,patch.dict(os.environ,RELAYCOMB_CONFIG_DIR=td):
            repo=Path(td)/"git"
            repo.mkdir()
            def git(*args):
                subprocess.run(["git","-C",str(repo),"-c","user.email=test@example.invalid",
                                "-c","user.name=Test",*args],capture_output=True,check=True)
            git("init")
            (repo/"secret.txt").write_text("A")
            git("add","secret.txt")
            git("commit","-m","test")
            other=Path(td)/"other"
            git("worktree","add","--detach",str(other))
            (repo/"secret.txt").write_text("B")
            (other/"secret.txt").write_text("C")
            key="d"*32
            with patch.object(engineer,"_gh_json",side_effect=AssertionError("network by default")):
                fs_ops.main(["--task",key,"--repo",str(repo),"--cost","0.4","--currency","USD",
                             "--tests","3/3","--agent-cost","1=0.12","--cleaned","--outcome","accepted"])
                item=fs_ops.records()[key]
            self.assertEqual(item["agents"],{"1":.12})
            self.assertFalse(fs_ops.valid(dict(item,agents={"1":1})))
            self.assertTrue(item["dirty"])
            self.assertTrue(item["cleaned"])
            self.assertEqual(item["conflicts"],1)
            self.assertNotIn("secret.txt",json.dumps(item))
            self.assertNotIn(td,json.dumps(item))
            self.assertEqual((Path(td)/"evidence.json").stat().st_mode & 0o777,0o600)
            fs_ops.main(["--task",key,"--remove"])
            self.assertFalse(fs_ops.records())

    def test_skip_and_cancellation_do_not_imply_success(self):
        self.assertEqual(engineer._run_state(dict(status="completed",conclusion="skipped")),"unknown")
        self.assertEqual(engineer._run_state(dict(status="completed",conclusion="cancelled")),"unknown")
        self.assertEqual(engineer._roll([]),"unknown")
        self.assertTrue(fs_ops.valid(dict(resources=engineer.local_resources())))
