"""End-to-end relay checks with ephemeral loopback ports and synthetic data."""
import http.client
import json
from pathlib import Path
import stat
import sys
import tempfile
import threading
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
import fs_server as server


def sample(device="station", seq=1):
    time = "2026-01-01T00:00:00.000Z"
    row = dict(id="sample_a", runtime="codex", count=1, title="任务", active=True,
               project="example", cwd="", start=time, last=time, truncated=False)
    node = dict(path="/root", role="lead", nick="", model="", state="运行中",
                last=time, start=time, tools=0)
    event = dict(time=time, kind="启动", src="/root", dst="", text="正文未同步")
    return dict(device=device, seq=seq, rows=[row],
                details={row["id"]: dict(nodes=[node], events=[event])})


class ServerTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name) / "config"
        self.db = self.root / "server.sqlite3"
        reader, writer = server.provision(self.root, "station", "工作站", init=True)
        self.reader = json.loads(reader.read_text())["token"]
        self.writer = json.loads(writer.read_text())["token"]
        self.start()
        self.addCleanup(self.stop)

    def start(self):
        self.relay = server.SyncServer(self.db, 0)
        self.worker = threading.Thread(target=self.relay.serve_forever, args=(0.02,), daemon=True)
        self.worker.start()

    def stop(self):
        self.relay.shutdown()
        self.worker.join(timeout=2)
        self.relay.server_close()

    def request(self, key, obj=None, **headers):
        client = http.client.HTTPConnection(*self.relay.server_address, timeout=4)
        if key is not None:
            headers["Authorization"] = "Bearer " + key
        if obj is not None:
            headers.setdefault("Content-Type", "application/json")
        try:
            raw = obj if isinstance(obj, bytes) or obj is None else json.dumps(obj)
            client.request("GET" if obj is None else "POST", "/v1/snapshots", raw, headers)
            res = client.getresponse()
            return res.status, json.loads(res.read() or b"null"), res.getheader("ETag")
        finally:
            client.close()

    def test_credentials_and_scope(self):
        for path in self.root.iterdir():
            self.assertEqual(stat.S_IMODE(path.stat().st_mode), 0o600)
        self.assertNotIn(self.writer.encode(), self.db.read_bytes())
        self.assertNotIn(self.reader.encode(), self.db.read_bytes())
        with self.assertRaises(FileExistsError):
            server.provision(self.root, "station", "New", init=True)
        with self.assertRaises(ValueError):
            server.provision(self.root, "../invalid", "Unsafe")
        self.assertEqual(self.request(None)[0], 401)
        self.assertEqual(self.request("A" * 43)[0], 401)
        self.assertEqual(self.request(self.reader, sample())[0], 403)
        self.assertEqual(self.request(self.writer)[0], 403)
        self.assertEqual(self.request(self.writer, sample("other"))[0], 403)
        self.assertEqual(self.request(self.reader, Origin="https://untrusted.invalid")[0], 403)
        self.assertEqual(self.request(self.reader)[1], dict(devices=[]))

    def test_order_restart_and_etag(self):
        def fetch(tag):
            return self.request(self.reader, **{"If-None-Match": tag})

        initial = self.request(self.reader)[2]
        obj = sample(seq=5)
        self.assertEqual(self.request(self.writer, obj)[:2], (200, {"seq": 5}))
        status, body, etag = fetch(initial)
        self.assertEqual(status, 200)
        first, = body["devices"]
        self.assertEqual(first["label"], "工作站")
        self.assertIsInstance(first["seen"], int)
        self.assertEqual(first["details"], obj["details"])
        self.stop()
        self.start()
        self.assertEqual(self.request(self.writer, obj)[0], 200)
        obj["rows"][0]["title"] = "different"
        self.assertEqual(self.request(self.writer, obj)[:2], (409, {"seq": 5}))
        self.assertEqual(self.request(self.writer, sample(seq=4))[:2], (409, {"seq": 5}))
        self.assertEqual(fetch(etag), (304, None, etag))
        self.assertEqual(self.request(self.writer, sample(seq=6))[0], 200)
        self.assertEqual(fetch(etag)[0], 200)
        self.assertEqual(self.request(self.writer, dict(device="station", seq=7, rows=[], details={}))[0], 200)
        self.assertEqual(self.request(self.reader)[1]["devices"][0]["rows"], [])

    def test_revoke_and_rotate(self):
        self.assertEqual(self.request(self.writer, sample())[0], 200)
        tag = self.request(self.reader)[2]
        new_key = json.loads(server.rotate_reader(self.root).read_bytes())["token"]
        self.assertEqual(self.request(self.reader)[0], 401)
        self.assertEqual(len(self.request(new_key)[1]["devices"]), 1)
        with self.assertRaises(ValueError):
            server.revoke_device(self.root, "")
        server.revoke_device(self.root, "station")
        self.assertEqual(self.request(self.writer, sample(seq=2))[0], 401)
        self.assertEqual(self.request(new_key, **{"If-None-Match": tag})[:2], (200, {"devices": []}))

    def test_two_devices_same_task(self):
        issued, = server.provision(self.root, "second", "Other")
        other = json.loads(issued.read_text())["token"]
        self.assertEqual(self.request(self.writer, sample(seq=2))[0], 200)
        self.assertEqual(self.request(other, sample("second"))[0], 200)
        items = self.request(self.reader)[1]["devices"]
        self.assertEqual({i["device"]: i["seq"] for i in items}, {"station": 2, "second": 1})

    def test_invalid_payloads_do_not_replace_data(self):
        self.assertEqual(self.request(self.writer, sample())[0], 200)
        for value in (b"not-json", dict(sample(), seq=True), dict(sample(), seq=2**63),
                      dict(sample(), details={}), dict(sample(), extra="hidden"),
                      dict(sample(), rows=sample()["rows"] * 2)):
            self.assertEqual(self.request(self.writer, value)[0], 400)
        self.assertEqual(self.request(self.reader)[1]["devices"][0]["seq"], 1)

    def test_body_limit_and_rate_bound(self):
        # Advertise the over-limit size without trying to send a large payload.
        self.assertEqual(self.request(self.writer, b"", **{"Content-Length": str(server.MAX_BODY + 1)})[0], 413)
        self.assertEqual(self.request(self.writer, b"{}", **{"Content-Type": "text/plain"})[0], 415)
        for _ in range(16):
            self.assertTrue(self.relay.allowed(""))
        self.assertFalse(self.relay.allowed(""))
        self.assertTrue(self.relay.allowed("station"))


if __name__ == "__main__":
    unittest.main()
