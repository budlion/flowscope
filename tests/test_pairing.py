from contextlib import closing
import http.client
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import threading
import unittest
from unittest.mock import patch
from urllib.parse import urlencode

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
import fs_server as relay
import fs_pair
import fs_sync


class PairingJourney(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        one, two = relay.provision(self.root, "test", "Example", init=True)
        self.reader, self.writer = [json.loads(f.read_bytes())["token"] for f in (one,two)]
        self.db = self.root/"server.sqlite3"
        self.start()
        self.owner = self.rotate()

    def start(self):
        self.server = relay.SyncServer(self.db, 0, allow_renaming=True)
        self.origin = self.server.web.origin
        self.addCleanup(self.server.server_close)
        thread = threading.Thread(target=self.server.serve_forever, args=(.01,), daemon=True)
        thread.start()
        self.addCleanup(thread.join,2)
        self.addCleanup(self.server.shutdown)

    def rotate(self):
        db = relay.connect(self.db)
        try:
            path = fs_pair.issue_owner(db, self.root, "https://test.invalid")
            self.assertEqual(path.stat().st_mode & 0o777, 0o600)
            return json.loads(path.read_bytes())["managementKey"]
        finally:
            db.close()

    def call(self, path, data=None, auth=None, **headers):
        con = http.client.HTTPConnection(*self.server.server_address, timeout=3)
        if auth:
            headers["Authorization"] = "Bearer "+auth
        if isinstance(data, dict):
            headers["Content-Type"]="application/json"
            data=json.dumps(data)
        elif data:
            headers["Content-Type"]="application/x-www-form-urlencoded"
        try:
            con.request("POST" if data is not None else "GET",path,data,headers)
            response=con.getresponse()
            return response.status, response.read(), response.headers
        finally:
            con.close()

    def pair(self, action, data=None, status=200, *, web=False):
        headers={"Origin":self.origin, "X-RelayComb":"pair"} if web else {}
        auth = None if action in ("claim","redeem") else self.owner
        result, raw, h = self.call(("/pair/" if web else "/v1/pair/")+action, data or {}, auth, **headers)
        self.assertEqual(result,status,(action, raw))
        self.last_headers=h
        return json.loads(raw or b"{}")

    def invite(self, web=False):
        code = self.pair("create")["code"]
        claim = self.pair("claim",dict(code=code,name="测试设备"),web=web)
        self.pair("claim",dict(code=code,name="其他设备"),410)
        self.pair("redeem", dict(ticket=claim["ticket"]),202,web=web)
        watch = self.pair("watch",dict(code=code))
        self.assertEqual(watch["check"],claim["check"])
        self.assertNotIn("ticket",watch)
        self.pair("approve",dict(code=code,check="wrong"),400)
        self.pair("approve",dict(code=code,check=watch["check"]))
        return dict(ticket=claim["ticket"])

    def test_native_revocation(self):
        ticket=self.invite()
        self.pair("redeem",ticket,410,web=True)
        new=self.pair("redeem",ticket)
        self.pair("redeem",ticket,410)
        token=new["token"]
        self.assertNotIn(token.encode(), self.db.read_bytes())
        self.assertNotIn(self.owner.encode(), self.db.read_bytes())
        self.assertEqual(self.call("/v1/snapshots",auth=token)[0],200)
        self.assertNotEqual(self.call("/v1/task-name",{},token)[0],200)
        self.assertNotEqual(self.call("/v1/snapshots",{},token)[0],200)
        self.assertEqual(self.pair("devices")["devices"][0]["id"],new["id"])
        status,_,h=self.call("/login",urlencode({"token":token}),Origin=self.origin)
        self.assertEqual(status,303)
        cookie=h["Set-Cookie"].split(";")[0]
        self.assertEqual(self.call("/view/?",Cookie=cookie)[0],200)
        self.server.shutdown()
        self.start()
        self.assertEqual(self.call("/v1/snapshots",auth=token)[0],200)
        self.pair("revoke",dict(id=new["id"]))
        self.assertEqual(self.call("/v1/snapshots",auth=token)[0],401)
        self.assertEqual(self.call("/v1/snapshots",auth=self.reader)[0],200)

    def test_web_ticket_is_cookie_only(self):
        ticket=self.invite(True)
        self.pair("redeem",ticket,410)
        self.assertEqual(self.pair("redeem",ticket,web=True),{})
        cookie=self.last_headers["Set-Cookie"]
        self.assertIn("HttpOnly",cookie)
        self.assertEqual(self.call("/view/?",Cookie=cookie)[0],200)
        self.pair("revoke",dict(id=self.pair("devices")["devices"][0]["id"]))
        self.assertEqual(self.call("/view/?",Cookie=cookie)[0],401)

    def test_trust_requires_https_and_cannot_change_after_claim(self):
        code = self.pair("create")["code"]
        request = dict(code=code, name="Mobile", remember="yes")
        self.pair("claim", request, 400, web=True)
        self.server.web.secure = True
        claim = self.pair("claim", request, web=True)
        self.assertIn("30 天", self.pair("watch", dict(code=code))["name"])
        self.pair("approve", dict(code=code, check=claim["check"]))
        ticket = dict(ticket=claim["ticket"])
        self.pair("redeem", dict(ticket, remember="yes"), 400, web=True)
        self.pair("redeem", ticket, web=True)
        cookie = self.last_headers["Set-Cookie"]
        self.assertIn("Max-Age=2592000", cookie)
        self.assertEqual(self.call("/view/alerts", Cookie=cookie)[0], 200)
        self.pair("revoke", dict(id=self.pair("devices")["devices"][0]["id"]))
        self.assertEqual(self.call("/view/alerts", Cookie=cookie)[0], 401)

    def test_separation_and_expiry(self):
        for key in (self.writer,self.reader):
            self.assertEqual(self.call("/v1/pair/create",{},key)[0],403)
        self.assertEqual(self.call("/v1/snapshots",auth=self.owner)[0],401)
        self.assertEqual(self.call("/pair/claim",{},Origin="https://other.invalid")[0],403)
        self.assertEqual(self.call("/v1/pair/create",{},self.owner,Origin=self.origin)[0],403)
        with patch.object(fs_pair,"LIFE", -1):
            code=self.pair("create")["code"]
        self.pair("claim",dict(code=code,name="A"),410)
        invite=self.pair("create")
        new=self.rotate()
        self.pair("devices",status=403)
        self.owner=new
        self.pair("watch",dict(code=invite["code"]),410)
        code=self.pair("create")["code"]
        self.pair("cancel",dict(code=code))
        self.pair("claim",dict(code=code,name="A"),410)

    def test_native_pairing_error_responses(self):
        # The native app distinguishes request rejection from a relay decision.
        path = "/v1/pair/claim"
        self.assertEqual(self.call(path, {}, Origin=self.origin)[:2], (403, b""))
        self.assertEqual(self.call("/v1/pair/devices", {})[:2], (401, b""))
        self.assertEqual(self.call("/v1/pair/devices", {}, self.reader)[:2], (403, b"{}"))
        self.assertEqual(self.call(path, {"name":"Example", "code":"00000000"})[:2], (410, b"{}"))
        with closing(relay.connect(self.db)) as db, db:
            db.execute("DELETE FROM pairing_owner")
        self.assertEqual(self.call(path, {})[:2], (403, b"{}"))
        self.assertEqual(self.call("/v1/pair/redeem", {})[:2], (403, b"{}"))

    def test_attempt_limit(self):
        for i in range(8):
            self.pair("claim",dict(code="00000000",name="A"),410)
        self.pair("claim",dict(code="12345678",name="A"),429)

    def test_native_private_pipe_and_legacy_file(self):
        from urllib.parse import urlsplit
        tmp = self.root/"viewer"
        tmp.mkdir(mode=0o700)
        old = tmp/"reader.json"
        before = json.dumps(dict(url="https://other.invalid",token="z"*43))
        old.write_text(before)
        process = subprocess.Popen([sys.executable,"-I","-B",str(Path(relay.__file__).with_name("monitor.py")),
                                    "--native","--native-reader"],stdin=subprocess.PIPE,stdout=subprocess.PIPE,
                                   env=dict(PATH=os.environ["PATH"],HOME=str(tmp),RELAYCOMB_CONFIG_DIR=str(tmp)))
        try:
            process.stdin.write((json.dumps(dict(url=self.origin,token=self.reader))+chr(10)).encode())
            process.stdin.flush()
            info=urlsplit(process.stdout.readline().decode().strip())
            local=http.client.HTTPConnection(info.hostname,info.port,timeout=4)
            local.request("GET",info.path+"connection",headers={"X-RelayComb":"settings"})
            result=local.getresponse().read()
            self.assertNotIn(self.reader.encode(),result)
            self.assertEqual(json.loads(result)["port"],self.server.server_port)
            local.request("POST",info.path+"connection",json.dumps(dict(host="127.0.0.1",port=self.server.server_port,
                token=self.reader,save=True,sessionOnly=True)),headers={"X-RelayComb":"settings","Content-Type":"application/json"})
            response=local.getresponse()
            self.assertEqual(json.loads(response.read()),dict(devices=0))
            local.close()
            self.assertEqual(old.read_text(),before)
            self.assertFalse((tmp/"client.json").exists())
        finally:
            process.stdin.close()
            process.wait(timeout=8)
            process.stdout.close()

    def test_local_viewer_and_cli_pairing(self):
        with patch.dict(os.environ,dict(RELAYCOMB_CONFIG_DIR=str(self.root/"client"))):
            code=self.pair("create")["code"]
            addr=("127.0.0.1",self.server.server_port)
            result=fs_sync.pair_request(*addr,"claim",code)
            ticket=result["ticket"]
            self.assertEqual(fs_sync.pair_request(*addr,"redeem",ticket),{})
            self.pair("approve",dict(code=code,check=result["check"]))
            token=fs_sync.pair_request(*addr,"redeem",ticket)["token"]
            self.assertEqual(fs_sync.verified_reader(*addr,token)[1],0)
            fs_sync.write_config("reader",dict(url="https://SAMPLE.invalid:443/",token=token))
            self.assertEqual(fs_sync.reader_for("sample.invalid",443)["token"],token)
            with self.assertRaises(ValueError):
                fs_sync.reader_for("elsewhere.invalid",443)

    def test_two_read_roles_and_no_revoked_cookie(self):
        token=self.pair("redeem",self.invite())["token"]
        def login(key):
            return self.call("/login",urlencode(dict(token=key)),Origin=self.origin)[2]["Set-Cookie"].split(";")[0]
        pair, old=login(token),login(self.reader)
        etag=self.call("/view/?",Cookie=pair)[2]["ETag"]
        self.assertEqual(self.call("/view/?",Cookie=old)[0],200)
        self.assertEqual(self.call("/view/?",Cookie=pair,**{"If-None-Match":etag})[0],304)
        self.pair("revoke",dict(id=self.pair("devices")["devices"][0]["id"]))
        self.assertEqual(self.call("/view/?",Cookie=pair,**{"If-None-Match":etag})[0],401)
