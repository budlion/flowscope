"""Snapshot upload content coding checks with ephemeral loopback ports and synthetic data."""
from contextlib import closing
import gzip
from hashlib import sha256
import http.client
import json
from pathlib import Path
import struct
import sys
import tempfile
import threading
import unittest
from unittest.mock import patch
import zlib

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


def plain(obj):
    return json.dumps(obj).encode()


def pack(obj, level=9):
    return gzip.compress(obj if isinstance(obj, bytes) else plain(obj), compresslevel=level, mtime=0)


def padded(obj, size):
    """Valid JSON of an exact size. Trailing whitespace is not part of the snapshot."""
    raw = plain(obj)
    assert len(raw) <= size
    return raw + b" " * (size - len(raw))


def malformed(raw):
    good = pack(raw)  # A ten byte header, the deflate stream, then CRC and length.
    middle = len(good) // 2
    return {
        "empty": b"",
        "not compressed": raw,
        "magic only": good[:2],
        "header only": good[:10],
        "half": good[:middle],
        "no trailer": good[:-8],
        "short trailer": good[:-1],
        "flipped data": good[:middle] + bytes([good[middle] ^ 0xFF]) + good[middle + 1:],
        "wrong checksum": good[:-8] + bytes([good[-8] ^ 1]) + good[-7:],
        "wrong length": good[:-4] + struct.pack("<I", len(raw) + 1),
        "trailing byte": good + b"\0",
        "trailing newline": good + b"\n",
        "second member": good + good,
        "empty second member": good + pack(b""),
        "zlib wrapper": zlib.compress(raw),
        "raw deflate": good[10:-8],
    }


class DecoderTest(unittest.TestCase):
    def test_limit_is_inclusive(self):
        self.assertEqual(server.inflate(pack(b"x" * 64), 64), (None, b"x" * 64))
        self.assertEqual(server.inflate(pack(b""), 0), (None, b""))
        self.assertEqual(server.inflate(pack(b"x" * 65), 64), (413, None))
        self.assertEqual(server.inflate(pack(b"x"), 0), (413, None))

    def test_output_is_bounded_without_flush(self):
        real, requested = zlib.decompressobj, []

        class Spy:
            def __init__(self, *args, **options):
                self.inner = real(*args, **options)

            def decompress(self, data, max_length=0):
                requested.append(max_length)
                return self.inner.decompress(data, max_length)

            def flush(self, *args):
                raise AssertionError("flush has no output bound")

            def __getattr__(self, name):
                return getattr(self.inner, name)

        bomb = pack(b"\0" * (8 << 20))
        with patch.object(server.zlib, "decompressobj", Spy):
            self.assertEqual(server.inflate(bomb, 1024), (413, None))
            self.assertEqual(server.inflate(pack(b"ok"), 1024), (None, b"ok"))
        self.assertEqual(requested, [1025, 1025])

    def test_malformed_streams(self):
        for name, body in malformed(plain(sample())).items():
            with self.subTest(name), self.assertRaises(ValueError):
                server.inflate(body, server.MAX_BODY)


class UploadEncodingTest(unittest.TestCase):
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

    def start(self, **options):
        self.relay = server.SyncServer(self.db, 0, **options)
        self.worker = threading.Thread(target=self.relay.serve_forever, args=(0.02,), daemon=True)
        self.worker.start()

    def stop(self):
        self.relay.shutdown()
        self.worker.join(timeout=2)
        self.relay.server_close()

    def unlimited(self):
        # Many sequential uploads. The request rate has its own test below.
        limit = patch.object(self.relay, "allowed", return_value=True)
        limit.start()
        self.addCleanup(limit.stop)

    def finish(self, client):
        res = client.getresponse()
        return res.status, json.loads(res.read() or b"null"), res.getheader("Accept-Encoding")

    def post(self, key, body, *codings, path="/v1/snapshots", length=None):
        """One Content-Encoding line per coding. length declares a size without sending it."""
        client = http.client.HTTPConnection(*self.relay.server_address, timeout=4)
        try:
            client.putrequest("POST", path)
            if key is not None:
                client.putheader("Authorization", "Bearer " + key)
            client.putheader("Content-Type", "application/json")
            for coding in codings:
                client.putheader("Content-Encoding", coding)
            client.putheader("Content-Length", str(len(body) if length is None else length))
            client.endheaders(body or None)
            return self.finish(client)
        finally:
            client.close()

    def get(self, key):
        client = http.client.HTTPConnection(*self.relay.server_address, timeout=4)
        try:
            client.request("GET", "/v1/snapshots", headers={"Authorization": "Bearer " + key})
            return self.finish(client)
        finally:
            client.close()

    def stored(self):
        with closing(server.connect(self.db)) as db:
            return db.execute("SELECT seq,digest,packet FROM peers WHERE device='station'").fetchone()

    def test_legacy_identity_and_advertisement(self):
        raw = plain(sample())
        self.assertEqual(self.post(self.writer, raw), (200, {"seq": 1}, "gzip"))
        self.assertEqual(self.post(self.writer, raw, "identity"), (200, {"seq": 1}, "gzip"))
        # Only an accepted, authenticated snapshot upload advertises the coding.
        changed = sample()
        changed["rows"][0]["title"] = "different"
        self.assertEqual(self.post(self.writer, plain(changed)), (409, {"seq": 1}, None))
        self.assertEqual(self.post(self.writer, b"not-json"), (400, None, None))
        self.assertEqual(self.post(None, raw), (401, None, None))
        self.assertEqual(self.post(self.reader, raw), (403, None, None))
        status, body, advertised = self.get(self.reader)
        self.assertEqual((status, len(body["devices"]), advertised), (200, 1, None))

    def test_gzip_roundtrip_and_resend(self):
        self.unlimited()
        obj = sample(seq=3)
        self.assertEqual(self.post(self.writer, pack(obj), "gzip"), (200, {"seq": 3}, "gzip"))
        seq, digest, packet = saved = self.stored()
        # The relay keeps the canonical plain JSON, exactly as for an identity upload.
        self.assertEqual((seq, digest), (3, sha256(server.encode(obj)).digest()))
        seen = json.loads(packet)["seen"]
        self.assertIsInstance(seen, int)
        self.assertEqual(packet, server.encode(dict(obj, label="工作站", seen=seen)))
        first, = self.get(self.reader)[1]["devices"]
        self.assertEqual((first["seq"], first["rows"], first["details"]), (3, obj["rows"], obj["details"]))
        # A retry is idempotent whichever coding or compression level carries it.
        self.assertEqual(self.post(self.writer, pack(obj), "gzip"), (200, {"seq": 3}, "gzip"))
        self.assertEqual(self.post(self.writer, pack(obj, level=1), "gzip"), (200, {"seq": 3}, "gzip"))
        self.assertEqual(self.post(self.writer, plain(obj)), (200, {"seq": 3}, "gzip"))
        self.assertEqual(self.stored(), saved)
        changed = sample(seq=3)
        changed["rows"][0]["title"] = "different"
        self.assertEqual(self.post(self.writer, pack(changed), "gzip"), (409, {"seq": 3}, None))
        self.assertEqual(self.post(self.writer, pack(sample(seq=2)), "gzip"), (409, {"seq": 3}, None))
        self.assertEqual(self.stored(), saved)
        # Content codings are case-insensitive. The schema still applies after decoding.
        self.assertEqual(self.post(self.writer, pack(sample(seq=4)), "GZip"), (200, {"seq": 4}, "gzip"))
        for bad in (b"not-json", dict(sample(seq=5), extra="hidden"), dict(sample(seq=5), details={})):
            self.assertEqual(self.post(self.writer, pack(bad), "gzip"), (400, None, None))
        self.assertEqual(self.get(self.reader)[1]["devices"][0]["seq"], 4)

    def test_push_and_history_receive_the_plain_snapshot(self):
        obj = sample(seq=2)
        with patch.object(self.relay.web, "push") as push, \
                patch.object(server.fs_history, "record") as record:
            push.enabled = True
            self.assertEqual(self.post(self.writer, pack(obj), "gzip"), (200, {"seq": 2}, "gzip"))
            self.assertEqual(self.post(self.writer, pack(obj), "gzip"), (200, {"seq": 2}, "gzip"))
        record.assert_called_once()  # The retry does not add history.
        self.assertEqual(record.call_args[0][1:], (obj, 0))
        self.assertEqual(push.updated.call_count, 2)
        for call in push.updated.call_args_list:
            self.assertEqual(call[0][:2], ("station", obj))

    def test_permission_denied_before_decoding(self):
        body, junk = pack(sample()), b"\x1f\x8b not a stream"
        with patch.object(server, "inflate", wraps=server.inflate) as inflate:
            for key in (None, "A" * 43):
                self.assertEqual(self.post(key, junk, "gzip"), (401, None, None))
                self.assertEqual(self.post(key, body, "gzip"), (401, None, None))
            self.assertEqual(self.post(self.reader, junk, "gzip"), (403, None, None))
            self.assertEqual(self.post(self.reader, body, "gzip"), (403, None, None))
            inflate.assert_not_called()
            # A reporter may only publish its own device, also when compressed.
            self.assertEqual(self.post(self.writer, pack(sample("other")), "gzip"), (403, {}, None))
            inflate.assert_called_once()
            self.assertEqual(self.get(self.reader)[1], dict(devices=[]))
            server.revoke_device(self.root, "station")
            self.assertEqual(self.post(self.writer, body, "gzip"), (401, None, None))
            inflate.assert_called_once()

    def test_rate_limit_precedes_decoding(self):
        with patch.object(server, "inflate", wraps=server.inflate) as inflate:
            while self.relay.allowed("station"):
                pass
            self.assertEqual(self.post(self.writer, pack(sample()), "gzip"), (429, None, None))
            inflate.assert_not_called()

    def test_other_uploads_cannot_use_gzip(self):
        self.stop()
        self.start(allow_renaming=True, allow_continuity=True)
        change = dict(id="sync.station.sample_a", name="阶段一")
        self.assertEqual(self.post(self.writer, plain(sample()))[0], 200)
        with patch.object(server, "inflate", wraps=server.inflate) as inflate:
            self.assertEqual(self.post(self.reader, pack(change), "gzip", path="/v1/task-name"), (415, {}, None))
            mark = dict(id="sync.station.sample_a", watch=True)
            self.assertEqual(self.post(self.reader, pack(mark), "gzip", path="/v1/continuity"), (415, {}, None))
            claim = dict(code="00000000", name="synthetic")
            self.assertEqual(self.post(None, pack(claim), "gzip", path="/v1/pair/claim"), (415, None, None))
            inflate.assert_not_called()
        # The same request without a coding still works and advertises nothing.
        self.assertEqual(self.post(self.reader, plain(change), path="/v1/task-name"), (200, {}, None))
        self.assertEqual(self.get(self.reader)[1]["devices"][0]["rows"][0]["title"], change["name"])

    def test_unknown_repeated_and_chained_codings(self):
        self.unlimited()
        body = pack(sample())
        for codings in (("br",), ("deflate",), ("zstd",), ("x-gzip",), ("compress",), ("",),
                        ("gzip, gzip",), ("gzip, identity",), ("identity, gzip",), ("gzip;q=1",),
                        ("gzip", "gzip"), ("gzip", "identity"), ("identity", "identity")):
            with self.subTest(codings), patch.object(server, "inflate", wraps=server.inflate) as inflate:
                self.assertEqual(self.post(self.writer, body, *codings), (415, None, None))
                inflate.assert_not_called()
        self.assertEqual(self.get(self.reader)[1], dict(devices=[]))
        self.assertEqual(self.post(self.writer, body, " gzip "), (200, {"seq": 1}, "gzip"))

    def test_wire_and_inflated_sizes_share_the_limit(self):
        self.unlimited()
        huge = server.MAX_BODY + 1
        # Advertise the over-limit wire size without trying to send a large payload.
        self.assertEqual(self.post(self.writer, b"", "gzip", length=huge), (413, None, None))
        for size in (huge, 32 << 20):
            bomb = pack(b" " * size)
            self.assertLess(len(bomb), 1 << 16)
            self.assertEqual(self.post(self.writer, bomb, "gzip"), (413, None, None))
        self.assertEqual(self.get(self.reader)[1], dict(devices=[]))
        with patch.object(server, "MAX_BODY", 4096):
            self.assertEqual(self.post(self.writer, padded(sample(seq=1), 4096)), (200, {"seq": 1}, "gzip"))
            exact = pack(padded(sample(seq=2), 4096))
            self.assertEqual(self.post(self.writer, exact, "gzip"), (200, {"seq": 2}, "gzip"))
            over = pack(padded(sample(seq=3), 4097))
            self.assertLess(len(over), 4096)
            self.assertEqual(self.post(self.writer, over, "gzip"), (413, None, None))
            self.assertEqual(self.post(self.writer, b"", "gzip", length=4097), (413, None, None))
            self.assertEqual(self.post(self.writer, b"", length=4097), (413, None, None))
        self.assertEqual(self.get(self.reader)[1]["devices"][0]["seq"], 2)

    def test_malformed_gzip_is_rejected(self):
        self.unlimited()
        raw = plain(sample(seq=2))
        for name, body in malformed(raw).items():
            with self.subTest(name):
                self.assertEqual(self.post(self.writer, body, "gzip"), (400, None, None))
        self.assertEqual(self.get(self.reader)[1], dict(devices=[]))
        self.assertEqual(self.post(self.writer, pack(raw), "gzip"), (200, {"seq": 2}, "gzip"))


if __name__ == "__main__":
    unittest.main()
