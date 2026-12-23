"""Check the hosted viewer over loopback with generated reader and writer keys."""
import gzip
import http.client
import json
from pathlib import Path
import sys
import tempfile
import threading
import unittest
from unittest.mock import patch
from urllib.parse import urlencode

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
import fs_hosted
import fs_server


class HostedTest(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        reader, writer = fs_server.provision(self.root, "station", "Sample", init=True)
        self.reader = json.loads(reader.read_text())["token"]
        self.writer = json.loads(writer.read_text())["token"]
        self.db = self.root / "server.sqlite3"
        # The server must work even without local sessions or the exported files.
        reader.unlink()
        writer.unlink()
        for target in ("monitor.Store", "fs_sync.load_config"):
            guard = patch(target, side_effect=AssertionError("Read local configuration"))
            guard.start()
            self.addCleanup(guard.stop)
        self.start()

    def start(self, origin=None, allow_renaming=False):
        self.server = fs_server.SyncServer(self.db, 0, origin, allow_renaming=allow_renaming)
        self.origin = self.server.web.origin
        self.addCleanup(self.server.server_close)
        worker = threading.Thread(target=self.server.serve_forever, args=(0.02,), daemon=True)
        worker.start()
        self.addCleanup(worker.join, 2)
        self.addCleanup(self.server.shutdown)

    def request(self, path, body=None, **headers):
        conn = http.client.HTTPConnection(*self.server.server_address, timeout=3)
        try:
            if body is not None:
                headers.setdefault("Content-Type", "application/x-www-form-urlencoded")
            conn.request("GET" if body is None else "POST", path, body, headers)
            response = conn.getresponse()
            return response.status, response.headers, response.read()
        finally:
            conn.close()

    def login(self, **headers):
        code, h, _ = self.request("/login", urlencode(dict(token=self.reader)), Origin=self.origin, **headers)
        self.assertEqual(code, 303)
        self.assertEqual(h["Location"], "/view/")
        cookie = h["Set-Cookie"]
        for attr in ["HttpOnly", "SameSite=Strict", "Max-Age=1800"]:
            self.assertIn(attr, cookie)
        self.assertNotIn(self.reader, cookie)
        return cookie

    def test_home_screen_icon_is_public_and_static(self):
        code, headers, icon = self.request("/apple-touch-icon.png")
        self.assertEqual(code, 200)
        self.assertEqual(headers["Content-Type"], "image/png")
        self.assertTrue(icon.startswith(b"\x89PNG"))
        self.assertEqual(int.from_bytes(icon[16:20], "big"), 180)
        self.assertIsNone(headers.get("Set-Cookie"))

    def test_trusted_login_reopen_expire_logout_and_origin(self):
        form = urlencode(dict(token=self.reader, remember="yes"))
        self.assertEqual(self.request("/login", form, Origin=self.origin)[0], 401)
        self.assertEqual(self.request("/view/alerts")[0], 403)
        origin = "https://example.test"
        host = {"Host": "example.test"}
        self.start(origin)
        def trusted():
            code, h, _ = self.request("/login", form, Origin=origin, **host)
            self.assertEqual(code, 303)
            cookie = h["Set-Cookie"]
            for attr in ["HttpOnly", "Secure", "SameSite=Strict", "Max-Age=2592000"]:
                self.assertIn(attr, cookie)
            return cookie.split(";")[0]
        cookie = trusted()
        sid = cookie.split("=")[1]
        self.assertNotIn(sid.encode(), self.db.read_bytes())
        self.assertNotIn(self.reader.encode(), self.db.read_bytes())
        self.start("https://other.test")
        self.assertEqual(self.request("/view/", Host="other.test", Cookie=cookie)[0], 303)
        self.start(origin)
        self.assertEqual(self.request("/view/", Cookie=cookie, **host)[0], 200)
        self.assertEqual(self.request("/view/alerts", **host)[0], 401)
        code, _, raw = self.request("/view/alerts", Cookie=cookie, **host)
        self.assertEqual(code, 200)
        self.assertEqual(set(json.loads(raw)), {"wait","fail","done","stamp"})
        self.assertEqual(self.request("/logout", b"", Cookie=cookie, Origin=origin, **host)[0], 303)
        self.assertEqual(self.request("/view/alerts", Cookie=cookie, **host)[0], 401)
        cookie = trusted()
        with patch.object(fs_hosted.time, "time", return_value=4102444800):
            self.assertEqual(self.request("/view/", Cookie=cookie, **host)[0], 303)

    def test_alert_projection_excludes_text_and_stale(self):
        rows = [dict(id=str(i), last="", title="PRIVATE") for i in range(4)]
        def task(state):
            return dict(nodes=[dict(path="/root", state=state)], events=[])
        details = {str(i):task(state) for i,state in enumerate(["等待确认","失败","完成","运行中"])}
        devices = {"device":("PRIVATE",0,0,rows,details)}
        a = fs_hosted.Snapshot(devices, (), 1).alerts()
        self.assertEqual([a[k] for k in ("wait","fail","done")], [1,1,1])
        self.assertNotIn("PRIVATE", json.dumps(a))
        rows[0]["last"] = "newer"
        self.assertEqual(fs_hosted.Snapshot(devices, (), 2).alerts(), a)
        self.assertEqual(fs_hosted.Snapshot(devices, ("device",), 3).alerts()["wait"], 0)

    def test_only_reader_can_view(self):
        self.assertEqual(self.request("/view/")[0], 303)
        self.assertEqual(self.request("/view/?")[0], 401)
        code, headers, page = self.request("/")
        self.assertEqual(code, 200)
        self.assertNotIn(self.reader.encode(), page)
        self.assertIn("frame-ancestors 'none'", headers["Content-Security-Policy"])
        self.assertIn("nonce-", headers["Content-Security-Policy"])
        self.assertEqual(self.request("/login", urlencode(dict(token=self.writer)), Origin=self.origin)[0], 401)
        cookie = self.login().split(";")[0]
        self.assertEqual(self.request("/v1/snapshots", Cookie=cookie)[0], 401)
        self.assertEqual(self.request("/v1/snapshots", b"{}", Cookie=cookie, Origin=self.origin)[0], 403)
        code, h, page = self.request("/view/", Cookie=cookie)
        self.assertEqual(code, 200)
        self.assertIn('data-hosted="true"', page.decode())
        self.assertIn('action="/logout"', page.decode())
        self.assertNotIn(self.reader.encode(), page)
        self.assertIn("no-store", h["Cache-Control"])
        self.assertIn(b"<script nonce=", page)

    def test_fast_shell_separates_auth_and_snapshot(self):
        cookie = self.login().split(";")[0]
        with patch.object(self.server.web, "load", side_effect=AssertionError("Decoded shell data")):
            code, plain_headers, plain = self.request("/view/", Cookie=cookie,
                                                       **{"Accept-Encoding": "gzip;q=0, br"})
            self.assertEqual(code, 200)
            self.assertIsNone(plain_headers["Content-Encoding"])
            code, headers, body = self.request("/view/", Cookie=cookie,
                                               **{"Accept-Encoding": "br, GZip; q=0.8"})
            self.assertEqual(code, 200)
            self.assertEqual(headers["Vary"], "Accept-Encoding")
            self.assertEqual(headers["Content-Encoding"], "gzip")
            self.assertEqual(int(headers["Content-Length"]), len(body))
            self.assertLess(len(body), len(plain))
            self.assertIn("no-store", headers["Cache-Control"])
            self.assertNotEqual(plain_headers["Content-Security-Policy"], headers["Content-Security-Policy"])
            for header, html in [(plain_headers, plain), (headers, gzip.decompress(body))]:
                nonce = header["Content-Security-Policy"].split("'nonce-")[1].split("'")[0]
                self.assertIn(('<script nonce="' + nonce + '">').encode(), html)
                self.assertNotIn(self.reader.encode(), html)
            fs_server.rotate_reader(self.root)
            self.assertEqual(self.request("/view/", Cookie=cookie)[0], 303)
        self.assertEqual(self.request("/view/?%40all%3A", Cookie=cookie)[0], 401)

    def test_snapshot_view_and_revoke(self):
        cookie = self.login().split(";")[0]
        attack = "</script><script>unexpected()</script>"
        row = dict(id="t", runtime="codex", title=attack, project="", active=True,
                   cwd="", start="", last="", count=1)
        agent = dict(path="/root", tools=0, state="运行中", start="", last="", nick="", model="")
        packet = dict(device="station", seq=1, rows=[row], details={"t": dict(nodes=[agent], events=[])})
        code, _, _ = self.request("/v1/snapshots", json.dumps(packet), **{
            "Authorization": "Bearer " + self.writer, "Content-Type": "application/json"})
        self.assertEqual(code, 200)
        self.assertNotIn(attack.encode(), self.request("/view/", Cookie=cookie)[2])
        url = "/view/?sync.station.t"
        code, h, data = self.request(url, Cookie=cookie)
        self.assertEqual(code, 200)
        parsed = json.loads(data)
        self.assertEqual(parsed["nodes"], [agent])
        self.assertEqual(parsed["rows"][0]["title"], attack)
        self.assertEqual(parsed["rows"][0]["origin"], "server")
        self.assertEqual(parsed["sync"]["devices"], 1)
        self.assertTrue(0 < parsed["rev"] < 2**53)
        self.assertEqual(h["ETag"], '"%s"' % parsed["rev"])
        cached = {"Cookie": cookie, "If-None-Match": h["ETag"]}
        self.assertEqual(self.request(url, **cached)[0], 304)
        overview = json.loads(self.request("/view/?%40all%3A", Cookie=cookie)[2])
        self.assertEqual(overview["clusters"][0]["id"], "sync.station.t")
        fs_server.revoke_device(self.root, "station")
        updated = json.loads(self.request(url, **cached)[2])
        self.assertEqual(updated["nodes"], [])
        self.assertEqual(updated["rows"], [])
        fs_server.rotate_reader(self.root)
        self.assertEqual(self.request(url, **cached)[0], 401)

    def test_host_csrf_logout_and_expiry(self):
        self.assertEqual(self.request("/", Host="wrong.invalid")[0], 403)
        self.assertEqual(self.request("/login", b"token=invalid")[0], 403)
        cookie = self.login().split(";")[0]
        self.assertEqual(self.request("/logout", b"", Origin="https://wrong.invalid", Cookie=cookie)[0], 403)
        self.assertEqual(self.request("/view/?", Cookie=cookie)[0], 200)
        code, headers, _ = self.request("/logout", b"", Origin=self.origin, Cookie=cookie)
        self.assertEqual(code, 303)
        self.assertIn("Max-Age=0", headers["Set-Cookie"])
        self.assertEqual(self.request("/view/?", Cookie=cookie)[0], 401)
        with patch.object(fs_hosted, "LIFETIME", 0):
            _, h, _ = self.request("/login", "token=" + self.reader, Origin=self.origin)
            cookie = h["Set-Cookie"].split(";")[0]
            self.assertEqual(self.request("/view/?", Cookie=cookie)[0], 401)

    def test_authenticated_rename_updates_all_viewers(self):
        path = "/view/task-name"
        change = json.dumps(dict(id="sync.station.t", name="检查新布局"))
        headers = {"X-RelayComb": "rename", "Content-Type": "application/json"}
        cookie = self.login().split(";")[0]
        self.assertEqual(self.request(path, change, Origin=self.origin, Cookie=cookie, **headers)[0], 403)
        self.start(allow_renaming=True)
        row = dict(id="t", runtime="codex", title="默认", project="", active=True,
                   cwd="", start="", last="", count=1)
        agent = dict(path="/root", tools=0, state="运行中", start="", last="", nick="", model="")
        packet = dict(device="station", seq=1, rows=[row], details={"t": dict(nodes=[agent], events=[])})
        self.assertEqual(self.request("/v1/snapshots", json.dumps(packet), **{
            "Authorization": "Bearer " + self.writer, "Content-Type": "application/json"})[0], 200)
        viewer = self.login().split(";")[0]
        editor = self.login().split(";")[0]
        url = "/view/?%40all%3A"
        tag = self.request(url, Cookie=viewer)[1]["ETag"]
        self.assertEqual(self.request(path, change, Origin=self.origin, **headers)[0], 401)
        self.assertEqual(self.request(path, change, Cookie=editor, Origin=self.origin)[0], 403)
        self.assertEqual(self.request(path, change, Cookie=editor, **headers)[0], 403)
        self.assertEqual(self.request(path, change, Cookie=editor, Origin="https://wrong.invalid", **headers)[0], 403)
        headers.update(Origin=self.origin, Cookie=editor)
        self.assertEqual(self.request(path, change, **headers)[0], 200)
        status, h, raw = self.request(url, Cookie=viewer, **{"If-None-Match": tag})
        self.assertEqual(status, 200)
        self.assertNotEqual(h["ETag"], tag)
        task = json.loads(raw)["rows"][0]
        self.assertEqual(task["title"], "检查新布局")
        self.assertTrue(task["renamed"] and task["canRename"])
        api = self.request("/v1/snapshots", Authorization="Bearer " + self.reader)
        self.assertEqual(json.loads(api[2])["devices"][0]["rows"][0]["title"], task["title"])
        fs_server.rotate_reader(self.root)
        self.assertEqual(self.request(path, change, **headers)[0], 401)

    def test_session_limit(self):
        with patch.object(fs_hosted, "MAX_SESSIONS", 2):
            oldest = self.login().split(";")[0]
            self.login()
            current = self.login().split(";")[0]
            self.assertEqual(self.request("/view/?", Cookie=oldest)[0], 401)
            self.assertEqual(self.request("/view/?", Cookie=current)[0], 200)

    def test_external_origin(self):
        for bad in ("http://bad.invalid", "https://bad.invalid/", "https://good.invalid@bad.invalid"):
            with self.assertRaises(ValueError):
                fs_hosted.external_origin(bad)
        self.start("https://sync.example.org")
        via = {"Host": "sync.example.org", "X-Forwarded-Proto": "http"}
        code, headers, page = self.request("/", **via)
        self.assertEqual((code, headers.get("Location"), page), (308, self.origin + "/", b""))
        self.assertEqual(self.request("/login", b"", **via)[0], 403)
        self.assertEqual(self.request("/v1/snapshots", **via)[0], 403)
        via["X-Forwarded-Proto"] = "https"
        self.assertIn("Strict-Transport-Security", self.request("/", **via)[1])
        self.assertEqual(self.request("/")[0], 403)
        self.assertIn("; Secure", self.login(Host="sync.example.org"))


if __name__ == "__main__":
    unittest.main()
