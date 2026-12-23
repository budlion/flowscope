"""Task-level incremental uploads. Synthetic data, ephemeral loopback ports, no account."""
from contextlib import closing
import gzip
from hashlib import sha256
import http.client
import json
from pathlib import Path
import sys
import tempfile
import threading
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
import fs_server as server
import fs_sync

PLAIN = http.client.HTTPConnection  # The recorder below replaces the module attribute.
TIME = "2026-01-01T00:00:00.000Z"
TEXT = "正文未同步" * 40


def task(uid, text=TEXT):
    row = dict(id=uid, runtime="codex", count=1, title="任务", active=True,
               project="example", cwd="", start=TIME, last=TIME, truncated=False)
    node = dict(path="/root", role="lead", nick="", model="", state="运行中",
                last=TIME, start=TIME, tools=0)
    event = dict(time=TIME, kind="启动", src="/root", dst="", text=text)
    return row, dict(nodes=[node], events=[event])


def snap(seq, *tasks, device="station"):
    """Each task is an ID or (ID, event text). The order given is the row order."""
    built = [task(*item) if isinstance(item, tuple) else task(item) for item in tasks]
    return dict(device=device, seq=seq, rows=[row for row, _ in built],
                details={row["id"]: detail for row, detail in built})


def digest(snapshot):
    return sha256(server.encode(snapshot)).hexdigest()


def mark(detail):
    return sha256(server.encode(detail)).hexdigest()


def offer(snapshot):
    return "1;base=" + digest(snapshot)


def delta(full, base, reuse=(), deleted=()):
    """A hand-built delta of full against base, independent of the client."""
    out = {name: value for name, value in full.items() if name != "details"}
    out.update(base=dict(seq=base["seq"], digest=digest(base)),
               reuse={uid: mark(base["details"][uid]) for uid in reuse},
               details={uid: item for uid, item in full["details"].items() if uid not in reuse},
               deleted=list(deleted))
    return out


class Reply:
    def __init__(self, status=200, seq=1, offer="", coding=""):
        self.status, self.seq = status, seq
        self.fields = {"Accept-Encoding": coding, "RelayComb-Delta": offer}

    def read(self, limit):
        return json.dumps(dict(seq=self.seq)).encode()

    def getheader(self, name, default=""):
        return self.fields.get(name, default)


class NegotiationTest(unittest.TestCase):
    """The client alone, against scripted replies."""
    def setUp(self):
        self.session = fs_sync.UploadSession(url="https://example.org", device="sample", token="x" * 43)
        self.sent, self.replies = [], []
        self.first = snap(1, "a", "b", device="sample")
        self.second = snap(2, "a", ("b", "changed"), device="sample")
        test = self

        class Connection:
            def __init__(self, host, port, timeout):
                pass

            def request(self, method, path, body, headers):
                test.sent.append((headers.get("Content-Encoding"), body))

            def getresponse(self):
                reply = test.replies.pop(0)
                if isinstance(reply, Exception):
                    raise reply
                return reply

            def close(self):
                pass

        stub = patch.object(fs_sync.http.client, "HTTPSConnection", Connection)
        stub.start()
        self.addCleanup(stub.stop)

    def send(self, payload, *replies):
        self.replies.extend(replies)
        status = fs_sync.exchange(self.session, payload)[0]
        self.assertEqual(self.replies, [])  # Exactly the scripted number of requests.
        return status

    def prime(self, payload, coding=""):
        """An upload the relay acknowledges with an offer for exactly this snapshot."""
        reply = Reply(seq=payload["seq"], offer=offer(payload), coding=coding)
        self.assertEqual(self.send(payload, reply), 200)
        self.assertEqual(self.session.delta_base[1:3], (payload["seq"], digest(payload)))
        del self.sent[:]

    def bodies(self):
        return [json.loads(gzip.decompress(body) if coding else body) for coding, body in self.sent]

    def test_base_needs_matching_offer_sequence_and_origin(self):
        before = json.dumps(self.session)
        for reply in (Reply(), Reply(offer="1;base=" + "0" * 64), Reply(offer="2;base=" + digest(self.first)),
                      Reply(offer=digest(self.first)), Reply(seq=9, offer=offer(self.first)),
                      Reply(409, offer=offer(self.first))):
            self.send(self.first, reply)
            self.assertIsNone(self.session.delta_base)
        # A payload that is not a task snapshot is sent as before and never negotiates.
        self.send(dict(seq=1, rows=["示例"]), Reply(offer="1;base=" + "0" * 64))
        self.assertIsNone(self.session.delta_base)
        self.assertTrue(all("base" not in body for body in self.bodies()))
        self.prime(self.first)
        self.assertEqual(json.dumps(self.session), before)  # Never part of the saved configuration.
        # A base is never used at a different origin, or by a new session.
        self.session["url"] = "https://new.example.org"
        self.send(self.second, Reply(seq=2, offer=offer(self.second)))
        self.assertEqual(self.bodies(), [self.second])
        self.assertEqual(self.session.delta_base[0], "https://new.example.org")
        self.session = fs_sync.UploadSession(self.session)
        self.assertIsNone(self.session.delta_base)

    def test_delta_carries_complete_rows_and_only_changed_details(self):
        self.prime(self.first)
        second = snap(2, ("b", "changed"), "c", "a", device="sample")
        self.assertEqual(self.send(second, Reply(seq=2, offer=offer(second))), 200)
        sent, = self.bodies()
        self.assertEqual(sent, dict(
            device="sample", seq=2, rows=second["rows"],
            base=dict(seq=1, digest=digest(self.first)),
            reuse={"a": mark(self.first["details"]["a"])},
            details={uid: second["details"][uid] for uid in "bc"}, deleted=[]))
        # What the relay rebuilds from its stored packet is the snapshot digested here.
        packet = server.encode(dict(self.first, label="", seen=0))
        self.assertEqual(server.rebuild(sent, packet), second)
        self.assertEqual(self.session.delta_base[1:3], (2, digest(second)))
        del self.sent[:]
        third = snap(3, "c", ("b", "changed"), device="sample")
        self.send(third, Reply(seq=3, offer=offer(third)))
        sent, = self.bodies()
        self.assertEqual(sent["base"], dict(seq=2, digest=digest(second)))
        self.assertEqual((sent["rows"], sent["details"], sent["deleted"], set(sent["reuse"])),
                         (third["rows"], {}, ["a"], {"b", "c"}))
        del self.sent[:]
        # Nothing to reuse, or a sequence not above the base: a plain full snapshot.
        fourth = snap(4, ("c", "new"), ("b", "newer"), device="sample")
        self.send(fourth, Reply(seq=4, offer=offer(fourth)))
        again = dict(fourth, seq=4)
        self.send(again, Reply(seq=4, offer=offer(again)))
        self.assertEqual(self.bodies(), [fourth, again])

    def test_downgraded_hub_gets_the_full_snapshot_once(self):
        for status in (400, 415):
            self.prime(self.first)
            self.assertEqual(self.send(self.second, Reply(status), Reply(seq=2)), 200)
            partial, full = self.bodies()
            self.assertEqual((partial["base"]["seq"], partial["seq"], full), (1, 2, self.second))
            # No offer came back. The following upload is complete again.
            self.assertIsNone(self.session.delta_base)
            del self.sent[:]
            self.send(self.second, Reply(seq=2))
            self.assertEqual(self.bodies(), [self.second])
            self.prime(self.first)
            self.assertEqual(self.send(self.second, Reply(status), Reply(status)), status)
            self.assertEqual(len(self.sent), 2)
            self.assertIsNone(self.session.delta_base)

    def test_never_retry_auth_failures_conflict_or_backpressure(self):
        for status in (401, 403, 409, 413, 429, 503):
            self.prime(self.first)
            self.assertEqual(self.send(self.second, Reply(status)), status)
            sent, = self.bodies()
            self.assertIn("base", sent)
            self.assertIsNone(self.session.delta_base)

    def test_missing_base_keeps_gzip_and_a_downgrade_drops_it(self):
        big = "正文" * 2000
        first = snap(1, ("a", big), ("b", big), device="sample")
        self.prime(first, coding="gzip")
        second = snap(2, ("a", big), ("b", "同步" * 2000), device="sample")
        acknowledged = Reply(seq=2, offer=offer(second), coding="gzip")
        self.assertEqual(self.send(second, Reply(412), acknowledged), 200)
        self.assertEqual([coding for coding, _ in self.sent], ["gzip", "gzip"])
        partial, full = self.bodies()
        self.assertEqual((set(partial["details"]), set(partial["reuse"]), full), ({"b"}, {"a"}, second))
        self.assertEqual(self.session.delta_base[1:3], (2, digest(second)))
        del self.sent[:]
        third = snap(3, ("a", big), ("b", "变更" * 2000), device="sample")
        acknowledged = Reply(seq=3, offer=offer(third), coding="gzip")
        self.assertEqual(self.send(third, Reply(400), acknowledged), 200)
        self.assertEqual([coding for coding, _ in self.sent], ["gzip", None])
        self.assertEqual(self.bodies()[1], third)
        del self.sent[:]
        # The longest exchange: stale base, then a hub without gzip. Never a fourth request.
        fourth = snap(4, ("a", big), ("b", "收尾" * 2000), device="sample")
        self.assertEqual(self.send(fourth, Reply(412), Reply(415), Reply(503)), 503)
        self.assertEqual([coding for coding, _ in self.sent], ["gzip", "gzip", None])
        self.assertEqual(self.bodies()[1:], [fourth, fourth])

    def test_transport_failure_reverts_to_a_full_snapshot(self):
        self.prime(self.first)
        with self.assertRaises(OSError):
            self.send(self.second, ConnectionResetError())
        self.assertIsNone(self.session.delta_base)
        del self.sent[:]
        self.send(self.second, Reply(seq=2))
        self.assertEqual(self.bodies(), [self.second])

    def test_full_size_limit_precedes_any_delta(self):
        row, detail = task("a")
        detail["events"] = [dict(detail["events"][0], text="z" * 4096)] * 520
        huge = dict(device="sample", seq=2, rows=[row], details={"a": detail})
        # As if the relay held exactly this content: the delta alone would be tiny.
        self.session.delta_base = ("https://example.org", 1, "0" * 64, fs_sync._marks(huge))
        with self.assertRaises(ValueError):
            self.send(huge)
        self.assertEqual(self.sent, [])


class RelayTest(unittest.TestCase):
    """A real relay on loopback. Requests of the sync client are recorded."""
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name) / "config"
        self.db = self.root / "server.sqlite3"
        reader, writer = server.provision(self.root, "station", "工作站", init=True)
        self.reader = json.loads(reader.read_text())["token"]
        self.writer = json.loads(writer.read_text())["token"]
        self.relay = server.SyncServer(self.db, 0)
        self.worker = threading.Thread(target=self.relay.serve_forever, args=(0.02,), daemon=True)
        self.worker.start()
        self.addCleanup(self.stop)
        # This suite is the v1 contract: a relay without ordered row patches (see test_rows).
        legacy = patch.object(server, "ROW_PATCHES", False)
        legacy.start()
        self.addCleanup(legacy.stop)
        limit = patch.object(self.relay, "allowed", return_value=True)
        limit.start()
        self.addCleanup(limit.stop)
        self.sent = []
        test = self

        class Recorded(PLAIN):
            def request(self, method, url, body=None, headers={}, **options):
                test.sent.append((headers.get("Content-Encoding"), body))
                super().request(method, url, body, headers, **options)

        wire = patch.object(fs_sync.http.client, "HTTPConnection", Recorded)
        wire.start()
        self.addCleanup(wire.stop)
        self.first = snap(1, "a", "b")
        self.second = snap(2, "a", ("b", "changed"))

    def stop(self):
        self.relay.shutdown()
        self.worker.join(timeout=2)
        self.relay.server_close()

    def session(self):
        return fs_sync.UploadSession(url="http://127.0.0.1:%d" % self.relay.server_port,
                                     token=self.writer, device="station")

    def upload(self, session, payload):
        return fs_sync.exchange(session, payload)[:2]

    def wire(self, index=-1):
        coding, body = self.sent[index]
        return json.loads(gzip.decompress(body) if coding else body)

    def post(self, key, obj, coding=None):
        """An upload by hand, as an old or a foreign client would send it."""
        body = json.dumps(obj).encode()
        headers = {"Content-Type": "application/json"}
        if key:
            headers["Authorization"] = "Bearer " + key
        if coding:
            headers["Content-Encoding"] = coding
            body = gzip.compress(body, mtime=0)
        client = PLAIN(*self.relay.server_address, timeout=4)
        try:
            client.request("POST", "/v1/snapshots", body, headers)
            res = client.getresponse()
            return res.status, json.loads(res.read() or b"null"), res.getheader("RelayComb-Delta")
        finally:
            client.close()

    def stored(self):
        with closing(server.connect(self.db)) as db:
            return db.execute("SELECT seq,digest,packet FROM peers WHERE device='station'").fetchone()

    def assertFull(self, snapshot):
        """The relay holds exactly what a full upload of snapshot would have stored."""
        seq, saved, packet = self.stored()
        self.assertEqual((seq, saved), (snapshot["seq"], sha256(server.encode(snapshot)).digest()))
        seen = json.loads(packet)["seen"]
        self.assertEqual(packet, server.encode(dict(snapshot, label="工作站", seen=seen)))
        client = PLAIN(*self.relay.server_address, timeout=4)
        try:
            client.request("GET", "/v1/snapshots", headers={"Authorization": "Bearer " + self.reader})
            device, = json.loads(client.getresponse().read())["devices"]
        finally:
            client.close()
        self.assertEqual((device["seq"], device["rows"], device["details"]),
                         (snapshot["seq"], snapshot["rows"], snapshot["details"]))

    def test_old_clients_are_unaffected(self):
        advertised = "1;base=" + digest(self.first)
        self.assertEqual(self.post(self.writer, self.first), (200, {"seq": 1}, advertised))
        self.assertEqual(self.post(self.writer, self.first, "gzip"), (200, {"seq": 1}, advertised))
        self.assertEqual(self.post(self.writer, snap(1, "a")), (409, {"seq": 1}, None))
        self.assertEqual(self.post(self.writer, dict(self.second, extra=1)), (400, None, None))
        self.assertEqual(self.post(self.writer, self.second, "gzip")[:2], (200, {"seq": 2}))
        self.assertFull(self.second)

    def test_client_sends_changes_reorders_deletes_and_heartbeats(self):
        session = self.session()
        before = json.dumps(session)
        self.assertEqual(self.upload(session, self.first), (200, {"seq": 1}))
        self.assertNotIn("base", self.wire())  # Nothing was negotiated yet.
        self.assertEqual(session.delta_base[1:3], (1, digest(self.first)))
        # Reordered rows, one changed task large enough for gzip, one new task.
        second = snap(2, ("b", "变更" * 1500), "a", "c")
        self.assertEqual(self.upload(session, second), (200, {"seq": 2}))
        sent = self.wire()
        self.assertEqual(self.sent[-1][0], "gzip")
        self.assertEqual(sent["base"], dict(seq=1, digest=digest(self.first)))
        self.assertEqual((sent["rows"], set(sent["details"]), sent["deleted"]),
                         (second["rows"], {"b", "c"}, []))
        self.assertEqual(sent["reuse"], {"a": mark(self.first["details"]["a"])})
        self.assertFull(second)
        third = snap(3, "c", ("b", "变更" * 1500))
        self.assertEqual(self.upload(session, third), (200, {"seq": 3}))
        sent = self.wire()
        self.assertEqual((sent["details"], sent["deleted"], set(sent["reuse"])), ({}, ["a"], {"b", "c"}))
        self.assertFull(third)
        heartbeat = dict(third, seq=4)
        self.assertEqual(self.upload(session, heartbeat), (200, {"seq": 4}))
        sent = self.wire()
        self.assertEqual((sent["base"]["seq"], sent["details"], sent["deleted"]), (3, {}, []))
        self.assertLess(len(self.sent[-1][1]), len(json.dumps(third["details"])) // 4)
        self.assertFull(heartbeat)
        self.assertEqual(len(self.sent), 4)
        self.assertEqual(json.dumps(session), before)

    def test_stale_baseline_resends_full_under_the_same_sequence(self):
        session = self.session()
        self.upload(session, self.first)
        # Another process of this device moved the relay on. The base is gone.
        other = snap(2, "a", ("b", "elsewhere"))
        self.assertEqual(self.post(self.writer, other)[:2], (200, {"seq": 2}))
        del self.sent[:]
        third = snap(3, "a", ("b", "newer"))
        self.assertEqual(self.upload(session, third), (200, {"seq": 3}))
        self.assertEqual(len(self.sent), 2)
        stale, full = self.wire(0), self.wire(1)
        self.assertEqual((stale["base"], stale["seq"]), (dict(seq=1, digest=digest(self.first)), 3))
        self.assertEqual(full, third)
        self.assertFull(third)
        # The full snapshot is the new base. The next change is incremental again.
        self.assertEqual(session.delta_base[1:3], (3, digest(third)))
        fourth = snap(4, "a", ("b", "newest"))
        self.assertEqual(self.upload(session, fourth), (200, {"seq": 4}))
        self.assertEqual(self.wire()["base"]["seq"], 3)
        self.assertFull(fourth)

    def test_stale_baseline_behind_the_relay_reports_the_conflict(self):
        session = self.session()
        self.upload(session, self.first)
        self.assertEqual(self.post(self.writer, snap(5, "a", "b"))[0], 200)
        saved = self.stored()
        del self.sent[:]
        self.assertEqual(self.upload(session, self.second), (409, {"seq": 5}))
        self.assertEqual(["base" in self.wire(index) for index in range(len(self.sent))], [True, False])
        self.assertIsNone(session.delta_base)
        self.assertEqual(self.stored(), saved)

    def test_lost_acknowledgement_stays_idempotent(self):
        session = self.session()
        self.upload(session, self.first)
        known = session.delta_base
        self.assertEqual(self.upload(session, self.second), (200, {"seq": 2}))
        saved = self.stored()
        for payload, expected in ((self.second, (200, {"seq": 2})),
                                  (snap(2, "a", ("b", "other")), (409, {"seq": 2}))):
            session.delta_base = known  # As if the reply to the delta never arrived.
            del self.sent[:]
            self.assertEqual(self.upload(session, payload), expected)
            self.assertEqual(["base" in self.wire(index) for index in range(len(self.sent))], [True, False])
            self.assertEqual(self.stored(), saved)

    def test_relay_requires_the_exact_acknowledged_base(self):
        good = delta(self.second, self.first, reuse=["a"])
        known = mark(self.first["details"]["a"])
        self.assertEqual(self.post(self.writer, good), (412, {}, None))  # Nothing uploaded yet.
        self.assertEqual(self.post(self.writer, self.first)[0], 200)
        saved = self.stored()
        missing = {
            "other sequence": dict(good, base=dict(good["base"], seq=2)),
            "other digest": dict(good, base=dict(seq=1, digest="0" * 64)),
            "other detail": dict(good, reuse={"a": "0" * 64}),
            "unknown task": dict(good, reuse={"a": known, "ghost": known}),
            "silent deletion": delta(snap(2, "a"), self.first, reuse=["a"]),
            "false deletion": dict(good, deleted=["ghost"]),
        }
        invalid = {
            "unknown field": dict(good, extra=1),
            "no manifest": {name: value for name, value in good.items() if name != "reuse"},
            "no deletions": {name: value for name, value in good.items() if name != "deleted"},
            "short digest": dict(good, base=dict(seq=1, digest="0" * 63)),
            "boolean sequence": dict(good, base=dict(good["base"], seq=True)),
            "extra base field": dict(good, base=dict(good["base"], extra=1)),
            "base is not an object": dict(good, base="1"),
            "manifest is a list": dict(good, reuse=["a"]),
            "mark is not a digest": dict(good, reuse={"a": "x"}),
            "repeated deletion": dict(good, deleted=["z", "z"]),
            "deleted and reused": dict(good, deleted=["a"]),
            "reused and resent": dict(good, details=self.second["details"]),
            "row without details": dict(good, rows=good["rows"] + [task("c")[0]]),
            "details without row": dict(good, rows=[row for row in good["rows"] if row["id"] != "a"]),
            "invalid resent detail": dict(good, details={"b": dict(nodes=[], events=[])}),
        }
        for expected, cases in (((412, {}, None), missing), ((400, None, None), invalid)):
            for name, body in cases.items():
                with self.subTest(name):
                    self.assertEqual(self.post(self.writer, body), expected)
                    self.assertEqual(self.post(self.writer, body, "gzip"), expected)
                    self.assertEqual(self.stored(), saved)
        self.assertEqual(self.post(self.writer, good), (200, {"seq": 2}, "1;base=" + digest(self.second)))
        self.assertFull(self.second)
        # Compressed, with a deletion and the optional usage list.
        third = dict(snap(3, "a", "c"), usage=[])
        body = delta(third, self.second, reuse=["a"], deleted=["b"])
        self.assertEqual(self.post(self.writer, body, "gzip"), (200, {"seq": 3}, "1;base=" + digest(third)))
        self.assertFull(third)

    def test_sequence_rules_are_those_of_a_full_upload(self):
        self.post(self.writer, self.first)
        good = delta(self.second, self.first, reuse=["a"])
        self.assertEqual(self.post(self.writer, good)[:2], (200, {"seq": 2}))
        saved = self.stored()
        advertised = "1;base=" + digest(self.second)
        # The base moved with the accepted delta. A repeat needs the full snapshot.
        self.assertEqual(self.post(self.writer, good), (412, {}, None))
        self.assertEqual(self.post(self.writer, self.second), (200, {"seq": 2}, advertised))
        self.assertEqual(self.post(self.writer, snap(2, "a", "b")), (409, {"seq": 2}, None))
        # A delta against the current base obeys the same comparison.
        same = delta(self.second, self.second, reuse=["a", "b"])
        self.assertEqual(self.post(self.writer, same), (200, {"seq": 2}, advertised))
        for stale in (delta(snap(2, "a", ("b", "other")), self.second, reuse=["a"]),
                      delta(snap(1, "a", ("b", "changed")), self.second, reuse=["a", "b"])):
            self.assertEqual(self.post(self.writer, stale), (409, {"seq": 2}, None))
        self.assertEqual(self.stored(), saved)

    def test_permission_precedes_reconstruction(self):
        self.post(self.writer, self.first)
        good = delta(self.second, self.first, reuse=["a"])
        saved = self.stored()
        laptop, = server.provision(self.root, "laptop", "笔记本")
        laptop = json.loads(laptop.read_text())["token"]
        with patch.object(server, "rebuild", wraps=server.rebuild) as rebuild:
            self.assertEqual(self.post(None, good), (401, None, None))
            self.assertEqual(self.post("A" * 43, good), (401, None, None))
            self.assertEqual(self.post(self.reader, good), (403, None, None))
            self.assertEqual(self.post(self.writer, dict(good, device="other")), (403, {}, None))
            # A base belongs to one device. Another reporter can neither name nor borrow it.
            self.assertEqual(self.post(laptop, good), (403, {}, None))
            self.assertEqual(self.post(laptop, dict(good, device="laptop")), (412, {}, None))
            # The credential is checked again inside the write transaction.
            with closing(server.connect(self.db)) as db:
                raw = json.dumps(good).encode()
                self.assertEqual(server.publish(db, "station", b"\0" * 32, raw), (401, {}))
            self.assertEqual(self.stored(), saved)
            server.revoke_device(self.root, "station")
            self.assertEqual(self.post(self.writer, good), (401, None, None))
            rebuild.assert_not_called()

    def test_size_limit_applies_to_the_reconstructed_snapshot(self):
        first = snap(1, ("a", "x" * 2500))
        second = snap(2, ("a", "x" * 2500), ("b", "y" * 1500))
        small = delta(second, first, reuse=["a"])
        self.assertLess(len(json.dumps(small)), 4096)
        self.assertGreater(len(server.encode(second)), 4096)
        with patch.object(server, "MAX_BODY", 4096):
            self.assertEqual(self.post(self.writer, first)[0], 200)
            saved = self.stored()
            self.assertEqual(self.post(self.writer, small), (413, {}, None))
            self.assertEqual(self.post(self.writer, small, "gzip"), (413, {}, None))
            self.assertEqual(self.stored(), saved)
            fits = snap(2, ("a", "x" * 2500), ("b", "y" * 10))
            self.assertEqual(self.post(self.writer, delta(fits, first, reuse=["a"]))[:2], (200, {"seq": 2}))
        self.assertFull(fits)

    def test_history_and_push_receive_the_reconstructed_snapshot(self):
        self.post(self.writer, self.first)
        good = delta(self.second, self.first, reuse=["a"])
        with patch.object(self.relay.web, "push") as push, \
                patch.object(server.fs_history, "record") as record:
            push.enabled = True
            self.assertEqual(self.post(self.writer, good)[0], 200)
            # Neither a stale nor an invalid delta reaches history or push.
            self.assertEqual(self.post(self.writer, good)[0], 412)
            self.assertEqual(self.post(self.writer, dict(good, extra=1))[0], 400)
        record.assert_called_once()
        self.assertEqual(record.call_args[0][1:], (self.second, 0))
        push.updated.assert_called_once()
        self.assertEqual(push.updated.call_args[0][:2], ("station", self.second))


if __name__ == "__main__":
    unittest.main()
