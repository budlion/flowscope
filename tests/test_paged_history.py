"""Synthetic retention, access and keyset checks. No live reader or network."""
from datetime import datetime, timezone
from email.message import Message
from io import BytesIO
import json
from pathlib import Path
import sqlite3
import sys
import time
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
import fs_history
import fs_hosted
import fs_pair
import fs_server


class HistoryPages(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.db.execute(fs_server.SCHEMA)
        fs_pair.schema(self.db)
        self.db.execute(fs_history.SCHEMA)
        self.server = SimpleNamespace(history_days=7, allowed=lambda _: True)
        self.reader = b"synthetic reader"
        with self.db:
            self.db.execute("INSERT INTO peers(device,label,key_hash) VALUES('','',?)", (self.reader,))
            self.db.execute("INSERT INTO peers(device,label,key_hash) VALUES('desk','',?)", (b"writer",))
        self.now = int(time.time()) - 100

    def record(self, start, count, stamp):
        rows, details = [], {}
        for index in range(start, start + count):
            uid = "sample_" + str(index)
            last = datetime.fromtimestamp(stamp, timezone.utc).isoformat()
            rows.append(dict(id=uid, last=last, start=last, project="PRIVATE", title="PRIVATE",
                             active=False, runtime="codex", ops=dict(cost=1, currency="USD", commit="PRIVATE")))
            details[uid] = dict(nodes=[], events=[])
        packet = dict(device="desk", rows=rows, details=details)
        with self.db:
            fs_history.record(self.db, packet, 7)
            self.db.execute("UPDATE peers SET packet=?,seq=seq+1 WHERE device='desk'", (json.dumps(packet),))

    def read(self, query=""):
        code, data = fs_history.read(SimpleNamespace(server=self.server), self.db, self.reader, query)
        self.assertEqual(code, 200)
        self.assertNotIn("PRIVATE", json.dumps(data))
        return data

    def test_live_links_cache_never_reuses_an_old_packet_or_access(self):
        self.record(0, 10, self.now)
        with self.db:
            self.db.execute("UPDATE peers SET digest=? WHERE device='desk'", (b'a',))
        statements = []
        self.db.set_trace_callback(statements.append)
        first = self.read('limit=5')
        second = self.read('limit=5&cursor=' + first['nextCursor'])
        self.assertTrue(all(s['live'] for s in first['samples'] + second['samples']))
        self.assertEqual(sum('SELECT packet FROM peers' in s for s in statements), 1)
        with self.db:
            self.db.execute("UPDATE peers SET digest=?,packet=? WHERE device='desk'",
                            (b'b', json.dumps(dict(rows=[]))))
        self.assertFalse(any(s['live'] for s in self.read()['samples']))
        self.assertEqual(sum('SELECT packet FROM peers' in s for s in statements), 2)
        with self.db:
            self.db.execute("DELETE FROM peers WHERE device=''")
        req = SimpleNamespace(server=self.server)
        self.assertEqual(fs_history.read(req, self.db, self.reader, 'limit=5'), (401, {}))

    def test_ties_expiry_and_legacy_shape(self):
        self.assertEqual(self.read("limit=50")["samples"], [])
        self.record(0, 52, self.now)
        self.record(52, 48, self.now - 1)
        self.db.execute("UPDATE task_history SET expires=0 WHERE task=?", (fs_history.token("desk", "sample_99"),))
        self.db.commit()
        legacy = self.read()
        self.assertEqual(set(legacy), {"samples", "days", "limitPerDevice"})
        self.assertEqual(len(legacy["samples"]), 99)
        first = self.read("limit=50")
        self.assertEqual(len(first["samples"]), 50)
        self.assertTrue(all(row["live"] is None for row in first["samples"]))
        cursor = first["nextCursor"]
        self.assertRegex(cursor, r"^[A-Za-z0-9_-]{32}$")
        self.assertEqual(fs_history.decode_cursor(cursor), (self.now, first["samples"][-1]["key"]))
        second = self.read("limit=50&cursor=" + cursor)
        self.assertIsNone(second["nextCursor"])
        self.assertEqual(first["samples"] + second["samples"], legacy["samples"])
        self.assertTrue(second["samples"][-1]["live"].startswith("sync.desk."))

    def test_newer_insert_and_deleted_boundary_do_not_shift_page(self):
        self.record(1, 6, self.now)
        ordered = [s["key"] for s in self.read()["samples"]]
        boundary = self.read("limit=3")["nextCursor"]
        self.record(7, 1, self.now + 1)
        with self.db:
            self.db.execute("DELETE FROM task_history WHERE task=?", (ordered[2],))
        page = self.read("cursor=" + boundary + "&limit=3")
        self.assertEqual([s["key"] for s in page["samples"]], ordered[3:])
        self.assertIsNone(page["nextCursor"])

    def test_query_is_bounded_and_reusable_by_proxy(self):
        self.record(1, 2, self.now)
        cursor = self.read("limit=1")["nextCursor"]
        self.assertEqual(fs_history.normalize_query("cursor=" + cursor + "&limit=1"), "limit=1&cursor=" + cursor)
        self.assertEqual(fs_history.normalize_query(""), "")
        for query in ("limit=0", "limit=-1", "limit=01", "limit=51", "limit=1&limit=2",
                      "limit=1&", "limit=1&other=1", "limit=1&cursor=", "cursor=" + cursor,
                      "limit=1&cursor=" + cursor + "&cursor=" + cursor, "limit=1&cursor=x",
                      "limit=1&cursor=" + "_" * 32, "limit=1%26secret", "limit=1\n", "limit=" + "9"*1000):
            with self.subTest(query=query):
                with self.assertRaises(ValueError):
                    fs_history.normalize_query(query)
                self.assertEqual(fs_history.read(SimpleNamespace(server=self.server), self.db, self.reader, query),
                                 (400, {}))

    def test_hosted_cookie_and_operations_header_required(self):
        self.record(1, 3, self.now)
        with patch.object(fs_hosted.fs_push, "Notifications"):
            site = fs_hosted.Hosted(1234, None)
        self.server.database = None
        sid = site.session("", login=self.reader)
        headers = Message()
        headers["Host"] = site.host
        headers["Cookie"] = site.cookie + "=" + sid

        def connect(_):
            db = sqlite3.connect(":memory:")
            self.db.backup(db)
            return db

        def call(path, expected):
            req = Mock(command="GET", path=path, headers=headers, server=self.server, wfile=BytesIO())
            site.route(req, connect, None)
            req.send_response.assert_called_once_with(expected)
            return json.loads(req.wfile.getvalue() or b"{}")

        route = "/view/history?limit=2"
        call(route, 403)
        headers["X-RelayComb"] = "operations"
        first = call(route, 200)
        self.assertEqual(first, self.read("limit=2"))
        self.assertEqual(call("/view/history", 200), self.read())
        call(route + "&secret=1", 400)
        call("/view/operations?limit=2", 404)
        route += "&cursor=" + first["nextCursor"]
        self.assertIsNone(call(route, 200)["nextCursor"])
        site.session(sid, remove=True)
        call(route, 401)

    def test_only_decodes_requested_page(self):
        self.record(1, 4, self.now)
        # A malformed row after the page boundary must never be decoded.
        with self.db:
            self.db.execute("UPDATE task_history SET summary='!' WHERE task=(SELECT max(task) FROM task_history)")
        self.assertEqual(len(self.read("limit=3")["samples"]), 3)

    def test_recheck_retention_and_reader_on_every_page(self):
        self.record(1, 4, self.now)
        query = "limit=2&cursor=" + self.read("limit=2")["nextCursor"]
        req = SimpleNamespace(server=self.server)
        for key in (b"writer", None, b"unknown"):
            self.assertEqual(fs_history.read(req, self.db, key, query), (401, {}))
        self.server.history_days = 0
        self.assertEqual(fs_history.read(req, self.db, self.reader, query), (404, {}))
        self.server.history_days = 7
        self.server.allowed = lambda _: False
        self.assertEqual(fs_history.read(req, self.db, self.reader, query), (429, {}))


if __name__ == "__main__":
    unittest.main()
