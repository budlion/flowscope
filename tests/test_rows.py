"""Ordered row patches of an incremental upload. Synthetic data, loopback only, no account."""
import json
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
sys.path.insert(0, str(Path(__file__).resolve().parent))
import fs_server as server
import fs_sync
import test_delta as v1  # Harness only. Its cases stay the v1 contract and run from their own module.

snap, digest, mark = v1.snap, v1.digest, v1.mark


def retitled(snapshot, uid, title="改名"):
    """The same snapshot with one changed row. Its detail is untouched."""
    rows = [dict(row, title=title) if row["id"] == uid else row for row in snapshot["rows"]]
    return dict(snapshot, rows=rows)


def row(snapshot, uid):
    return next(item for item in snapshot["rows"] if item["id"] == uid)


def ordered(full, base, order, reuse=(), deleted=()):
    """A hand-built row patch of full against base, independent of the client."""
    out = v1.delta(full, base, reuse, deleted)
    del out["rows"]
    out["order"] = order
    return out


class ClientTest(unittest.TestCase):
    """The client alone, against scripted replies."""
    setUp = v1.NegotiationTest.setUp
    send = v1.NegotiationTest.send
    bodies = v1.NegotiationTest.bodies

    def prime(self, payload, rows="1"):
        reply = v1.Reply(seq=payload["seq"], offer=v1.offer(payload))
        reply.fields["RelayComb-Rows"] = rows
        self.assertEqual(self.send(payload, reply), 200)
        del self.sent[:]

    def test_rows_need_their_own_offer_beside_an_acknowledged_base(self):
        before = json.dumps(self.session)
        # A row offer without an acknowledged base negotiates nothing at all.
        reply = v1.Reply()
        reply.fields["RelayComb-Rows"] = "1"
        self.send(self.first, reply)
        self.assertIsNone(self.session.delta_base)
        # A v1 relay, or any other value, keeps the v1 delta with complete rows.
        for rows in ("", "2", "1;base=" + "0" * 64, "true"):
            self.prime(self.first, rows)
            self.assertIsNone(self.session.delta_base[5])
            self.send(self.second, v1.Reply(seq=2))
            sent, = self.bodies()
            self.assertEqual((sent["rows"], "order" in sent), (self.second["rows"], False))
            del self.sent[:]
        self.prime(self.first)
        origin, seq, base, marks, device, index = self.session.delta_base
        self.assertEqual((origin, seq, base, device), ("https://example.org", 1, digest(self.first), "sample"))
        # Positions by digest only: no row content is kept, and nothing is saved.
        self.assertEqual(sorted(index.values()), [0, 1])
        self.assertTrue(all(type(key) is bytes and len(key) == 32 for key in index))
        self.assertEqual(json.dumps(self.session), before)

    def test_patch_references_unchanged_rows_in_their_new_order(self):
        first = snap(1, "a", "b", "c", "d", "x", device="sample")
        second = retitled(snap(2, "d", "a", "b", "c", ("e", "new"), device="sample"), "c")
        self.prime(first)
        self.send(second, v1.Reply(seq=2))
        sent, = self.bodies()
        self.assertNotIn("rows", sent)
        # Moved, a run of two, changed in full, added in full. The deleted row is simply absent.
        self.assertEqual(sent["order"], [3, [0, 2], row(second, "c"), row(second, "e")])
        self.assertEqual((sent["base"], sent["deleted"], set(sent["details"]), set(sent["reuse"])),
                         (dict(seq=1, digest=digest(first)), ["x"], {"e"}, {"a", "b", "c", "d"}))
        self.assertIsNone(self.session.delta_base)  # No offer came back with this reply.

    def test_patch_is_bound_to_the_device_and_origin_of_its_base(self):
        self.prime(self.first)
        other = snap(2, "a", "b", device="other")
        self.send(other, v1.Reply(seq=2))
        sent, = self.bodies()
        self.assertEqual(sent, other)  # No cross-device detail manifest either.
        del self.sent[:]
        self.prime(self.first)
        self.session["url"] = "https://new.example.org"
        self.send(self.second, v1.Reply(seq=2))
        self.assertEqual(self.bodies(), [self.second])

    def test_rows_that_cannot_be_referenced_are_sent_complete(self):
        self.prime(self.first)
        # No row survived: every row is new, so the v1 form is used.
        renamed = dict(self.second, rows=[dict(item, title="全部") for item in self.second["rows"]])
        self.send(renamed, v1.Reply(seq=2))
        sent, = self.bodies()
        self.assertEqual((sent["rows"], "order" in sent), (renamed["rows"], False))
        del self.sent[:]
        # Identical rows have no single position, so such a base carries no row index.
        twin = snap(1, "a", "a", device="sample")
        self.prime(twin)
        self.assertIsNone(self.session.delta_base[5])

    def test_heartbeat_saves_most_of_a_v1_delta(self):
        first = snap(1, *("task-%03d" % n for n in range(100)), device="sample")
        beat = dict(first, seq=2)
        self.prime(first)
        base = self.session.delta_base
        self.send(beat, v1.Reply(seq=2))
        (_, body), = self.sent
        self.assertEqual(json.loads(body)["order"], [[0, 100]])
        old = json.dumps(fs_sync._delta(beat, base, fs_sync._marks(beat)), ensure_ascii=False,
                         separators=(",", ":")).encode()
        self.assertEqual(json.loads(old)["rows"], beat["rows"])
        self.assertLess(len(body) * 3, len(old))
        self.assertEqual(self.session.last_transfer["sent"], len(body))
        self.assertTrue(self.session.last_transfer["row_patch"])

    def test_lost_base_falls_back_once_under_the_same_sequence(self):
        for status in (412, 400, 415):
            self.prime(self.first)
            self.assertEqual(self.send(self.second, v1.Reply(status), v1.Reply(seq=2)), 200)
            patched, full = self.bodies()
            self.assertEqual((patched["order"], patched["seq"]), ([[0, 2]], 2))
            self.assertEqual(full, self.second)  # Never a second, different delta.
            self.assertFalse(self.session.last_transfer["row_patch"])
            del self.sent[:]
        self.prime(self.first)
        self.assertEqual(self.send(self.second, v1.Reply(412), v1.Reply(412)), 412)
        self.assertEqual(len(self.sent), 2)
        self.assertIsNone(self.session.delta_base)


class RelayTest(unittest.TestCase):
    """A real relay on loopback that offers row patches."""
    stop, session, upload, wire = (v1.RelayTest.stop, v1.RelayTest.session, v1.RelayTest.upload,
                                   v1.RelayTest.wire)
    post, stored, assertFull = v1.RelayTest.post, v1.RelayTest.stored, v1.RelayTest.assertFull

    def setUp(self):
        v1.RelayTest.setUp(self)
        self.offered(True)

    def offered(self, value):
        switch = patch.object(server, "ROW_PATCHES", value)
        switch.start()
        self.addCleanup(switch.stop)

    def test_client_patches_reorders_additions_changes_and_deletions(self):
        session = self.session()
        before = json.dumps(session)
        first = snap(1, "a", "b", "c", "d", "x")
        self.assertEqual(self.upload(session, first), (200, {"seq": 1}))
        self.assertEqual(self.wire(), first)
        second = retitled(snap(2, "d", "a", ("b", "changed"), "c", "e"), "c")
        self.assertEqual(self.upload(session, second), (200, {"seq": 2}))
        sent = self.wire()
        self.assertEqual(sent["order"], [3, [0, 2], row(second, "c"), row(second, "e")])
        self.assertEqual((set(sent["details"]), sent["deleted"], set(sent["reuse"]), "rows" in sent),
                         ({"b", "e"}, ["x"], {"a", "c", "d"}, False))
        self.assertFull(second)
        beat = dict(second, seq=3)
        self.assertEqual(self.upload(session, beat), (200, {"seq": 3}))
        self.assertEqual((self.wire()["order"], self.wire()["details"]), ([[0, 5]], {}))
        self.assertFull(beat)
        self.assertEqual((len(self.sent), json.dumps(session)), (3, before))

    def test_malformed_references_never_change_the_stored_snapshot(self):
        first = snap(1, "a", "b", "c")
        offer = "1;base=" + digest(first)
        self.assertEqual(self.post(self.writer, first), (200, {"seq": 1}, offer))
        beat, keep = dict(first, seq=2), ("a", "b", "c")
        shapes = (True, {"0": 1}, "012", None, [True, 1, 2], [0.0, 1, 2], ["0", 1, 2], [None, 1, 2],
                  [-1, 1, 2], [0, 0, 1, 2], [[0, 2], 1, 2], [[0, 3], 0], [[0, 1], 1, 2], [[0], 1, 2],
                  [[0, 2, 1], 2], [[0, True], 2], [[0, -2], 1, 2], [[127, 2]], [[0, 129]], [128],
                  [2 ** 70], [[0, 2 ** 70]], [[[0, 2]], 2], [0] * 129,
                  [first["rows"][0]] * 129)
        for order in shapes:
            with self.subTest(order=str(order)[:40]):
                self.assertEqual(self.post(self.writer, ordered(beat, first, order, keep))[0], 400)
        # Well formed, but not positions of this exact base.
        for order in ([0, 1, 2, 3], [[0, 4]], [[1, 3]], [0, 1, 2, 127]):
            with self.subTest(order=order):
                self.assertEqual(self.post(self.writer, ordered(beat, first, order, keep))[0], 412)
        # The rebuilt snapshot must pass exactly the checks of a full upload.
        missing = ordered(beat, first, [[0, 2]], keep)              # A kept task without its row.
        orphan = ordered(snap(2, "a", "b"), first, [[0, 3]], ("a", "b"), ["c"])  # A row of a deleted task.
        twice = ordered(beat, first, [[0, 3], first["rows"][0]], keep)  # One ID in two rows.
        both = dict(ordered(beat, first, [[0, 3]], keep), rows=beat["rows"])
        bare = dict(beat, order=[[0, 3]])                           # A full snapshot cannot carry one.
        extra = dict(ordered(beat, first, [[0, 3]], keep), more=1)
        for name, body in dict(missing=missing, orphan=orphan, twice=twice, both=both, bare=bare,
                               extra=extra).items():
            with self.subTest(name=name):
                self.assertEqual(self.post(self.writer, body)[0], 400)
        stale = ordered(beat, dict(first, seq=9), [[0, 3]], keep)
        other = ordered(dict(beat, device="other"), first, [[0, 3]], keep)
        self.assertEqual((self.post(self.writer, stale)[0], self.post(self.writer, other)[0],
                          self.post(self.reader, ordered(beat, first, [[0, 3]], keep))[0]), (412, 403, 403))
        self.assertFull(first)
        # The same base still takes a valid reorder, also compressed.
        turned = dict(beat, rows=beat["rows"][::-1])
        self.assertEqual(self.post(self.writer, ordered(turned, first, [2, 1, 0], keep), "gzip")[:2],
                         (200, {"seq": 2}))
        self.assertFull(turned)

    def test_v1_and_plain_peers_keep_working_beside_the_offer(self):
        advertised = "1;base=" + digest(self.first)  # Byte for byte the v1 offer.
        self.assertEqual(self.post(self.writer, self.first), (200, {"seq": 1}, advertised))
        self.assertEqual(self.post(self.writer, v1.delta(self.second, self.first, ["a"]))[:2],
                         (200, {"seq": 2}))
        self.assertFull(self.second)
        third = snap(3, "b")
        self.assertEqual(self.post(self.writer, third, "gzip")[:2], (200, {"seq": 3}))
        self.assertFull(third)

    def test_downgraded_relay_gets_the_full_snapshot_then_v1_deltas(self):
        session = self.session()
        self.upload(session, self.first)
        self.offered(False)  # The relay no longer knows row patches.
        self.assertEqual(self.upload(session, self.second), (200, {"seq": 2}))
        self.assertEqual((self.wire(-2)["order"], self.wire(-2)["seq"], self.wire()), ([[0, 2]], 2, self.second))
        self.assertEqual(len(self.sent), 3)
        self.assertFull(self.second)
        self.assertIsNone(session.delta_base[5])
        third = snap(3, "b", "a")
        self.assertEqual(self.upload(session, third), (200, {"seq": 3}))
        self.assertEqual((self.wire()["rows"], "order" in self.wire(), len(self.sent)), (third["rows"], False, 4))
        self.assertFull(third)

    def test_expired_base_resends_full_once_and_negotiates_again(self):
        session, rival = self.session(), self.session()
        self.upload(session, self.first)
        self.assertEqual(self.upload(rival, snap(2, "b", "z")), (200, {"seq": 2}))
        del self.sent[:]
        third = snap(3, "b", "a", "c")
        self.assertEqual(self.upload(session, third), (200, {"seq": 3}))
        self.assertEqual((self.wire(0)["order"], self.wire(0)["base"]["seq"], self.wire(0)["seq"]),
                         ([1, 0, row(third, "c")], 1, 3))
        self.assertEqual((self.wire(1), len(self.sent)), (third, 2))  # One fallback, same sequence.
        self.assertFull(third)
        # The acknowledged fallback is the new base. A restarted reporter has none.
        beat = dict(third, seq=4)
        self.assertEqual(self.upload(session, beat), (200, {"seq": 4}))
        self.assertEqual((self.wire()["order"], self.wire()["base"]["seq"]), ([[0, 3]], 3))
        fresh = fs_sync.UploadSession(session)
        self.assertIsNone(fresh.delta_base)
        self.assertEqual(self.upload(fresh, dict(beat, seq=5)), (200, {"seq": 5}))
        self.assertEqual(self.wire(), dict(beat, seq=5))
        # The rival still names sequence 2. Its patch expires the same way.
        self.assertEqual(self.upload(rival, snap(6, "z", "b")), (200, {"seq": 6}))
        self.assertEqual((self.wire(-2)["order"], self.wire()), ([1, 0], snap(6, "z", "b")))
        self.assertFull(snap(6, "z", "b"))

    def test_lost_acknowledgement_stays_idempotent(self):
        session = self.session()
        self.upload(session, self.first)
        base = session.delta_base
        self.assertEqual(self.upload(session, self.second), (200, {"seq": 2}))
        session.delta_base = base  # As if the reply to sequence 2 never arrived.
        self.assertEqual(self.upload(session, self.second), (200, {"seq": 2}))
        self.assertEqual((self.wire(-2)["order"], self.wire()), ([[0, 2]], self.second))
        self.assertFull(self.second)


if __name__ == "__main__":
    unittest.main()
