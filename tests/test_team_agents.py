"""Offline contract checks for per-node agents and parallel sibling runs. Synthetic data only."""

import json
from pathlib import Path
import subprocess
import sys
import tempfile
import time
import unittest
import uuid

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
import fs_team
from fs_team_store import Store, encode


def git(root, *args):
    return subprocess.run(
        [
            "git",
            "-C",
            str(root),
            "-c",
            "core.hooksPath=/dev/null",
            "-c",
            "commit.gpgSign=false",
            "-c",
            "user.name=Fixture",
            "-c",
            "user.email=test@example.invalid",
            *args,
        ],
        capture_output=True,
        check=True,
    )


def reply(stage, ctx):
    if stage == "handoff":
        return json.dumps({"received": ctx["receipt"]})
    if stage in ("core", "ui"):
        body = "revised secret body" if ctx.get("feedback") else "secret body"
        return json.dumps(dict(summary="done", files={p: body for p in ctx["files"]}))
    if stage == "impact":
        return '{"compatible":true,"reason":"I1 is stable"}'
    return stage + " report"


class Agents(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name) / "fixture"
        self.root.mkdir()
        git(self.root, "init", "-q")
        (self.root / "a.py").write_text("old")
        git(self.root, "add", "a.py")
        git(self.root, "commit", "-m", "initial")
        self.store = Store(self.root, self.root.parent / "db")
        self.addCleanup(self.store.db.close)

    def cmd(self, op, **kw):
        p = dict(op=op, request=uuid.uuid4().hex)
        p.update(kw)
        return self.store.change(p, True)

    def create(self, **kw):
        self.id = self.cmd(
            "create", title="sample", items=["A", "B"], flow=1, core=["a.py"], ui=["b.html"], **kw
        )

    def t(self):
        return self.store.get(self.id)

    def task(self):
        return self.store.view()["tasks"][0]

    def send(self, op, **kw):
        t = self.t()
        p = dict(id=self.id, seq=t["seq"], rev=t["rev"], candidate=t["candidate"])
        p.update(kw)
        return self.cmd(op, **p)

    def claim(self):
        r = self.store.reserve()
        self.store.started(r["id"], 1234)
        return r

    def ok(self, r):
        return self.store.finish(r["id"], reply(r["stage"], json.loads(r["input"])))

    def do(self, *stages):
        for stage in stages:
            self.send("run", step=stage)
            r = self.claim()
            self.assertEqual(stage, r["stage"])
            self.assertEqual("returned", self.ok(r))

    def plan(self):
        self.do("pm", "design")
        self.send("approve")
        self.do("tech")

    def pair(self, step):
        self.send("agents", step=step, tools=["claude", "agy"])
        self.send("run", step=step)
        a, b = self.claim(), self.claim()
        self.assertEqual(["claude", "agy"], [a["seat"], b["seat"]])
        self.assertIsNone(self.store.reserve())
        return a, b

    def test_defaults_persist_snapshot_and_legacy_fallback(self):
        self.assertEqual(["claude"], self.store.view()["defaults"]["pm"])
        self.cmd("agents", step="pm", tools=["agy", "claude"])
        for bad in (["claude", "claude"], [], ["gpt"], ["claude", "agy", "agy"], "claude", [["agy"]]):
            with self.assertRaises(ValueError):
                self.cmd("agents", step="pm", tools=bad)
        for step in ("chat", "unknown", None, ["pm"]):
            with self.assertRaises(ValueError):
                self.cmd("agents", step=step, tools=["agy"])
        reopened = Store(self.root, self.store.path.parent)
        try:
            view = reopened.view()
            self.assertEqual(["agy", "claude"], view["defaults"]["pm"])
            self.assertEqual(["agy"], view["defaults"]["design"])
            self.assertFalse(view["tasks"])
        finally:
            reopened.db.close()
        self.create()
        self.cmd("agents", step="pm", tools=["claude"])
        self.assertEqual(["agy", "claude"], self.task()["agents"]["pm"])
        self.assertEqual(["claude"], self.store.view()["defaults"]["pm"])
        old = self.t()
        for key in ("agents", "batch", "choices"):
            old.pop(key)
        with self.store.tx():
            self.store.db.execute("UPDATE tasks SET data=? WHERE id=?", (encode(old), self.id))
        self.assertEqual(["claude"], self.task()["agents"]["pm"])
        self.assertEqual({}, self.task()["choices"])
        self.send("run", step="pm")
        self.assertEqual("claude", self.claim()["tool"])
        self.assertIsNone(self.store.reserve())

    def test_task_agents_locked_once_step_has_work(self):
        self.create()
        stale = self.t()
        self.send("agents", step="pm", tools=["agy"])
        with self.assertRaises(ValueError):
            self.send("agents", step="design", tools=["claude"], seq=stale["seq"])
        self.send("run", step="pm")
        with self.assertRaises(ValueError):
            self.send("agents", step="pm", tools=["claude"])
        r = self.claim()
        self.assertEqual(("agy", "agy"), (r["tool"], r["seat"]))
        self.ok(r)
        with self.assertRaises(ValueError):
            self.send("agents", step="pm", tools=["claude"])
        self.send("agents", step="design", tools=["claude", "agy"])
        self.assertEqual(["agy"], self.store.view()["defaults"]["design"])

    def test_pair_waits_for_all_then_choice_gates_downstream(self):
        self.create()
        a, b = self.pair("pm")
        self.assertEqual("returned", self.store.finish(a["id"], "first plan"))
        task = self.task()
        self.assertNotIn("pm", task["done"])
        self.assertFalse(task["choices"])
        self.assertNotIn("design", task["ready"])
        with self.assertRaises(ValueError):
            self.send("choose", step="pm", run=a["id"])
        self.assertEqual("returned", self.store.finish(b["id"], "second plan"))
        self.assertEqual(
            [
                dict(id=a["id"], tool="claude", text="first plan"),
                dict(id=b["id"], tool="agy", text="second plan"),
            ],
            self.task()["choices"]["pm"],
        )
        for step in ("pm", "design"):
            with self.assertRaises(ValueError):
                self.send("run", step=step)
        with self.assertRaises(ValueError):
            self.send("agents", step="pm", tools=["agy"])
        with self.assertRaises(ValueError):
            self.send("choose", step="pm", run=uuid.uuid4().hex)
        request = dict(self.t(), op="choose", step="pm", run=b["id"], request="pick")
        request = {k: request[k] for k in ("id", "rev", "seq", "op", "step", "run", "request")}
        self.assertEqual(self.id, self.store.change(request, True))
        self.assertEqual(self.id, self.store.change(request, True))
        self.assertEqual("second plan", self.t()["done"]["pm"]["text"])
        self.assertFalse(self.task()["choices"])
        with self.assertRaises(ValueError):
            self.send("choose", step="pm", run=a["id"])
        self.assertFalse(self.store.finish(a["id"], "late"))
        self.do("design")

    def test_retry_only_failed_sibling_and_keep_files_private(self):
        self.create()
        self.plan()
        a, b = self.pair("core")
        self.assertEqual("failed", self.store.finish(a["id"], "invalid"))
        with self.assertRaises(ValueError):
            self.send("retry", step="core", tool="agy")
        self.assertEqual("returned", self.ok(b))
        view = self.store.view()
        task = view["tasks"][0]
        self.assertEqual([dict(id=b["id"], tool="agy", text="done")], task["choices"]["core"])
        self.assertIn("core", task["problems"])
        self.assertNotIn("core", task["done"])
        self.assertIn("core", task["ready"])
        self.assertNotIn("secret body", json.dumps(view))
        with self.assertRaises(ValueError):
            self.send("retry", step="core", tool="agy")
        self.send("retry", step="core", tool="claude")
        self.assertFalse(self.task()["choices"])
        with self.assertRaises(ValueError):
            self.send("choose", step="core", run=b["id"])
        c = self.claim()
        self.assertEqual("claude", c["tool"])
        self.assertIsNone(self.store.reserve())
        self.ok(c)
        task = self.task()
        self.assertEqual([c["id"], b["id"]], [x["id"] for x in task["choices"]["core"]])
        self.assertNotIn("core", task["problems"])
        self.send("choose", step="core", run=c["id"])
        self.assertEqual({"a.py": "secret body"}, self.t()["done"]["core"]["files"])
        view = self.store.view()
        self.assertNotIn("secret body", json.dumps(view))
        self.assertNotIn("core", view["tasks"][0]["ready"])

    def test_tampered_result_cannot_be_chosen(self):
        self.create()
        a, b = self.pair("pm")
        self.store.finish(a["id"], "first plan")
        self.store.finish(b["id"], "second plan")
        with self.store.tx():
            swapped = encode({"text": "swapped"})
            self.store.db.execute("UPDATE runs SET result=? WHERE id=?", (swapped, a["id"]))
        with self.assertRaises(ValueError):
            self.send("choose", step="pm", run=a["id"])
        self.send("choose", step="pm", run=b["id"])

    def test_cancel_late_restart_and_single_survivor(self):
        self.create()
        self.send("agents", step="pm", tools=["claude", "agy"])
        self.send("run", step="pm")
        a = self.claim()
        queued = next(r for r in self.store.view()["runs"] if r["status"] == "queued")
        self.send("stop", run=queued["id"])
        self.assertFalse(self.task()["choices"])
        self.store.recover()
        self.assertFalse(self.store.finish(a["id"], "late"))
        self.assertFalse(self.task()["choices"])
        self.send("reconcile", run=a["id"], confirmed=True)
        task = self.task()
        self.assertEqual([], task["choices"]["pm"])
        self.assertIn("pm", task["problems"])
        self.send("retry", step="pm", tool="agy")
        b = self.claim()
        self.assertEqual("agy", b["tool"])
        self.send("stop", run=b["id"])
        self.assertEqual("cancelled", self.store.finish(b["id"], "ignored"))
        self.assertEqual([], self.task()["choices"]["pm"])
        self.send("retry", step="pm", tool="claude")
        c = self.claim()
        self.store.finish(c["id"], "only plan")
        task = self.task()
        self.assertEqual([dict(id=c["id"], tool="claude", text="only plan")], task["choices"]["pm"])
        self.assertIn("pm", task["problems"])
        self.assertNotIn("pm", task["done"])
        self.send("choose", step="pm", run=c["id"])
        self.assertEqual("only plan", self.t()["done"]["pm"]["text"])
        self.assertNotIn("pm", self.t()["problems"])

    def test_return_cycle_drops_old_review_candidates(self):
        self.create()
        self.plan()
        self.do("core", "handoff", "ui")
        self.send("integrate")
        a, b = self.pair("qa")
        self.ok(a)
        self.ok(b)
        self.send("reject", step="qa", reviewer="QA", text="evidence", lane="core", instruction="fix")
        self.assertFalse(self.task()["choices"])
        with self.assertRaises(ValueError):
            self.send("choose", step="qa", run=a["id"])
        self.do("core")
        self.send("integrate")
        self.send("run", step="qa")
        c, d = self.claim(), self.claim()
        self.ok(c)
        self.assertNotIn("qa", self.t()["opinions"])
        self.ok(d)
        self.send("choose", step="qa", run=d["id"])
        self.assertEqual("qa report", self.t()["opinions"]["qa"])
        self.assertNotIn("qa", self.t()["done"])

    def test_revision_discards_pending_candidates(self):
        self.create()
        self.plan()
        self.do("core")
        a, b = self.pair("handoff")
        self.ok(a)
        self.ok(b)
        self.send("proposal", text="Add focus", items=["A", "B", "C"])
        self.do("impact", "art")
        self.send("adopt", keep=True)
        self.assertEqual(2, self.t()["rev"])
        self.assertFalse(self.task()["choices"])
        with self.assertRaises(ValueError):
            self.send("choose", step="handoff", run=a["id"])
        self.send("run", step="handoff")
        c, d = self.claim(), self.claim()
        self.ok(c)
        self.ok(d)
        self.send("choose", step="handoff", run=c["id"])
        self.assertIn("handoff", self.t()["done"])

    def test_head_drift_quarantines_sibling_and_blocks_choice(self):
        self.create()
        a, b = self.pair("pm")
        self.ok(a)
        git(self.root, "commit", "--allow-empty", "-m", "new")
        self.assertEqual("stale", self.ok(b))
        task = self.task()
        self.assertEqual([a["id"]], [c["id"] for c in task["choices"]["pm"]])
        self.assertIn("pm", task["problems"])
        with self.assertRaises(ValueError):
            self.send("choose", step="pm", run=a["id"])
        self.assertNotIn("pm", self.t()["done"])

    def test_kept_core_pair_survives_adopted_revision(self):
        self.create()
        self.plan()
        a, b = self.pair("core")
        self.ok(a)
        self.send("proposal", text="Add focus", items=["A", "B", "C"])
        self.do("impact", "art")
        self.send("adopt", keep=True)
        self.assertNotIn("core", self.t()["done"])
        self.assertEqual("returned", self.ok(b))
        self.assertEqual([a["id"], b["id"]], [c["id"] for c in self.task()["choices"]["core"]])
        self.send("choose", step="core", run=a["id"])
        self.assertEqual(2, self.t()["rev"])
        self.assertEqual(1, self.t()["done"]["core"]["revision"])

    def test_scheduler_returns_both_candidates_and_chat_uses_primary(self):
        self.cmd("agents", step="pm", tools=["agy", "claude"])
        self.create()
        self.send("ask", roles=["pm"], text="status?")
        chat = self.store.reserve()
        self.assertEqual(("agy", "chat"), (chat["tool"], chat["seat"]))
        self.assertIsNone(self.store.reserve())
        self.store.started(chat["id"], 1)
        self.store.finish(chat["id"], "reply")

        class Fake:
            def call(self, tool, stage, context, run, started, stop):
                started(321)
                return reply(stage, context), "fake"

        host = fs_team.Host(self.store, Fake())
        host.start()
        self.addCleanup(host.close)
        self.send("auto", auto=True)
        host.wake.set()
        until = time.monotonic() + 3

        def pm():
            return sorted(r["status"] for r in self.store.view()["runs"] if r["stage"] == "pm")

        while pm() != ["returned", "returned"] and time.monotonic() < until:
            time.sleep(0.01)
        self.assertEqual(["returned", "returned"], pm())
        task = self.task()
        self.assertCountEqual(["agy", "claude"], [r["tool"] for r in task["choices"]["pm"]])
        self.assertNotIn("design", task["ready"])
        self.assertNotIn("pm", task["done"])


if __name__ == "__main__":
    unittest.main()
