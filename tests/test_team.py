"""Offline integration checks for the local-only team workbench."""

import http.client
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import threading
import time
import unittest
import uuid
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
import fs_team
from fs_team_store import Store, obligations
from fs_team_worker import StageOutputError, Transport, output_for


def git(root, *args, **kw):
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
        **kw,
    )


def demo_transport(stage, ctx):
    if stage == "handoff":
        return json.dumps({"received": ctx["receipt"]})
    if stage in ("core", "ui"):
        return json.dumps(
            dict(
                summary="done",
                files={p: "new data" if not ctx.get("feedback") else "revised data" for p in ctx["files"]},
            )
        )
    if stage == "impact":
        return '{"compatible":true,"reason":"I1 is stable"}'
    return stage + " report"


class Team(unittest.TestCase):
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
        self.id = self.create()

    def create(self, **kw):
        p = dict(
            op="create",
            request=uuid.uuid4().hex,
            title="sample",
            items=["A", "B"],
            flow=1,
            core=["a.py"],
            ui=["b.html"],
        )
        p.update(kw)
        return self.store.change(p, True)

    def t(self):
        return self.store.get(self.id)

    def send(self, op, **kw):
        t = self.t()
        p = dict(
            id=self.id,
            op=op,
            request=uuid.uuid4().hex,
            seq=t["seq"],
            rev=t["rev"],
            candidate=t["candidate"],
        )
        p.update(kw)
        return self.store.change(p, True)

    def launch(self, stage):
        self.send("run", step=stage)
        r = self.store.reserve()
        self.assertEqual(r["stage"], stage)
        self.store.started(r["id"], 1234)
        return r

    def finish(self, r):
        return self.store.finish(r["id"], demo_transport(r["stage"], json.loads(r["input"])))

    def do(self, *stages):
        for stage in stages:
            self.assertEqual("returned", self.finish(self.launch(stage)))

    def plan(self):
        self.do("pm", "design")
        self.send("approve")
        self.do("tech")

    def build(self):
        self.plan()
        self.do("core", "handoff", "ui")
        self.send("integrate")

    def proposal(self):
        self.send("proposal", text="Add focus", items=["A", "B", "C"])
        self.do("impact", "art")

    def test_long_documents_survive_approval_and_handoff(self):
        documents = {}
        for stage in ("pm", "design", "tech"):
            if stage == "tech":
                self.send("approve")
            r = self.launch(stage)
            self.assertEqual(documents, json.loads(r["input"])["materials"])
            documents[stage] = "# " + stage + "\n" + "设" * 5000
            self.assertEqual("returned", self.store.finish(r["id"], documents[stage]))
            self.assertEqual(documents[stage], self.t()["done"][stage]["text"])
        r = self.launch("handoff")
        self.assertEqual(documents, json.loads(r["input"])["materials"])
        self.assertEqual("returned", self.finish(r))

    def test_design_errors_are_specific_and_retryable(self):
        self.do("pm")
        for reply, reason in ((" \n\t", "为空"), ("设" * 22000, "66000.*65536")):
            r = self.launch("design")
            self.assertEqual("failed", self.store.finish(r["id"], reply))
            task = self.store.view()["tasks"][0]
            self.assertNotIn("design", task["done"])
            self.assertRegex(task["problems"]["design"], reason)
            self.assertIn("重试", task["problems"]["design"])
            self.assertNotIn("设" * 10, str(task))
        self.do("design")
        self.assertNotIn("design", self.t()["problems"])

    def test_output_limits_are_stage_specific_utf8_bytes(self):
        document = "设" * 21845 + "x"
        for stage in ("pm", "design", "tech", "art"):
            self.assertEqual(document, output_for(stage, document, {})["text"])
            with self.assertRaisesRegex(StageOutputError, "65537.*65536"):
                output_for(stage, document + "x", {})
        for stage in ("chat", "role_custom", "qa", "review", "handoff", "impact"):
            with self.assertRaisesRegex(StageOutputError, "12001.*12000"):
                output_for(stage, "设" * 4000 + "x", {})
        for stage in ("core", "ui"):
            ctx = dict(files={"a.py": "old"})
            with self.assertRaisesRegex(StageOutputError, "144001.*144000"):
                output_for(stage, "x" * 144001, ctx)
            with self.assertRaisesRegex(StageOutputError, "96001.*96000"):
                output_for(stage, json.dumps({"files": {"a.py": "x" * 96001}}), ctx)

    def test_invalid_code_replies_stay_out_of_results_and_errors(self):
        self.plan()
        for reply, reason in (
            ('{"files": "private-marker"', "JSON"),
            ('{"files":{"private-marker":"x"}}', "文件名"),
            ('{"files":{"a.py":"old"},"summary":"private-marker"}', "未修改"),
        ):
            r = self.launch("core")
            self.assertEqual("failed", self.store.finish(r["id"], reply))
            problem = self.t()["problems"]["core"]
            self.assertIn(reason, problem)
            self.assertNotIn("private-marker", str(self.t()))
            result = self.store.db.execute("SELECT result FROM runs WHERE id=?", (r["id"],)).fetchone()
            self.assertEqual({}, json.loads(result[0]))
            detail = self.store.db.execute("SELECT detail FROM events ORDER BY seq DESC LIMIT 1").fetchone()
            self.assertEqual({"error": problem, "id": r["id"]}, json.loads(detail[0]))
        with patch("fs_team_store.output_for", side_effect=ValueError("private-marker")):
            self.assertEqual("failed", self.store.finish(self.launch("core")["id"], "invalid"))
        self.assertNotIn("private-marker", str(self.t()))
        self.do("core")

    def test_persist_pinned_and_approval(self):
        self.do("pm")
        with self.assertRaises(ValueError):
            self.send("approve")
        self.do("design")
        old = self.t()
        self.send("revise", items=["C"], text="Change it")
        self.assertNotIn("pm", self.t()["done"])
        with self.assertRaises(ValueError):
            self.send("approve", seq=old["seq"], rev=old["rev"])
        reopened = Store(self.root, self.store.path.parent)
        try:
            self.assertEqual(reopened.view()["tasks"][0]["items"], ["C"])
        finally:
            reopened.db.close()

    def test_policy_and_dedup(self):
        trial = self.store.trial("设计和QA并行")
        with self.assertRaises(ValueError):
            self.store.trial("设计和QA并行，跳过用户评审，自动发布")
        for _ in range(10):
            self.assertEqual(trial, self.store.trial("设计和QA并行"))
        with self.assertRaises(ValueError):
            self.send("policy", flow=1, text="质量通过后设计复核", trial=trial["trial"])
        self.send("policy", flow=1, text="设计和QA并行", trial=trial["trial"])
        key = self.create(flow=2, request="one")
        self.assertEqual(key, self.create(flow=2, request="one"))
        self.assertEqual("parallel", self.store.get(key)["mode"])
        self.assertEqual("serial", self.t()["mode"])
        self.assertIsNone(self.store.reserve())

    def test_restart_resumes_same_queue_only_on_confirmation(self):
        self.send("auto", auto=True)
        before = self.store.live(self.id)[0]["id"]
        for _ in range(2):
            self.store.recover()
            self.assertFalse(self.t()["auto"])
            self.assertTrue(self.t()["resumeAuto"])
            self.assertIsNone(self.store.reserve())
            self.assertEqual([(r["id"], r["status"]) for r in self.store.live(self.id)], [(before, "paused")])
        self.send("auto", auto=True)
        self.assertNotIn("resumeAuto", self.t())
        self.assertEqual(self.store.reserve()["id"], before)
        self.assertIsNone(self.store.reserve())
        self.store.recover()
        self.send("auto", auto=True)
        self.assertIsNone(self.store.reserve())
        self.assertEqual([r["status"] for r in self.store.live(self.id)], ["unknown"])

    def test_seats_and_crash(self):
        self.send("run", step="pm")
        a = self.store.reserve()
        self.create(auto=True)
        self.assertIsNone(self.store.reserve())
        self.store.recover()
        self.assertIsNone(self.store.reserve())
        self.assertFalse(self.finish(a))
        self.assertIn("unknown", [r["status"] for r in self.store.view()["runs"]])
        self.send("reconcile", run=a["id"], confirmed=True)
        self.assertIsNone(self.store.reserve())
        self.do("pm")

    def test_late_chat_and_change(self):
        self.plan()
        core = self.launch("core")
        self.send("ask", roles=["ui", "design"], text="Where?")
        one = self.store.reserve()
        self.store.started(one["id"], 10)
        self.assertEqual(one["seat"], "chat")
        self.assertEqual("running", json.loads(one["input"])["progress"]["in_flight"]["core"])
        self.assertIsNone(self.store.reserve())
        self.store.finish(core["id"], "invalid")
        self.proposal()
        self.send("adopt", keep=True)
        self.assertEqual("returned", self.store.finish(one["id"], "Old reply"))
        self.assertEqual(1, self.t()["messages"][0]["rev"])
        self.assertEqual(2, self.t()["rev"])
        self.assertNotIn("handoff", self.t()["done"])
        self.assertFalse(self.store.finish(one["id"], "again"))
        self.assertEqual(self.t()["messages"][0]["answer"], "Old reply")
        key = self.create()
        self.assertFalse(self.store.get(key)["messages"])

    def test_stale_receipt_and_multiple_lanes(self):
        self.plan()
        self.do("core", "handoff")
        old = obligations(self.t())
        self.proposal()
        ui = self.launch("ui")
        with self.assertRaises(ValueError):
            self.send("adopt", keep=True)
        self.finish(ui)
        with self.assertRaises(ValueError):
            self.send("integrate")
        self.send("adopt", keep=True)
        self.assertIn("core", self.t()["done"])
        self.assertNotIn("ui", self.t()["done"])
        bad = self.launch("handoff")
        self.assertEqual("failed", self.store.finish(bad["id"], json.dumps({"received": old})))
        self.assertIn("签收", self.t()["problems"]["handoff"])
        self.assertNotIn(old["design"], self.t()["problems"]["handoff"])
        with self.assertRaises(ValueError):
            self.send("run", step="ui")
        self.do("handoff", "ui")
        self.send("integrate")
        self.assertTrue(self.t()["candidate"])

    def test_defer(self):
        self.plan()
        self.do("core", "handoff")
        self.proposal()
        self.do("ui")
        self.send("defer")
        self.send("integrate")
        self.assertEqual(1, self.t()["rev"])

    def test_review_and_patch(self):
        self.build()
        t = self.t()
        git(self.root, "apply", "--check", "-", input=t["done"]["integrate"]["patch"].encode())
        self.assertEqual((self.root / "a.py").read_text(), "old")
        with self.assertRaises(ValueError):
            self.send("pass", step="review", reviewer="A", text="check")
        self.send("pass", step="qa", reviewer="A", text="tests")
        with self.assertRaises(ValueError):
            self.send("pass", step="review", reviewer="a", text="check")
        self.send(
            "reject", step="review", reviewer="B", text="layout", lane="ui", instruction="adjust contrast"
        )
        self.do("ui")
        self.send("integrate")
        with self.assertRaises(ValueError):
            self.send("pass", step="qa", reviewer="A", text="old tests", candidate=t["candidate"])
        self.do("qa")
        self.assertNotIn("qa", self.t()["done"])
        self.send("pass", step="qa", reviewer="A", text="new tests")
        self.send("pass", step="review", reviewer="B", text="verified")
        self.send("decision", text="await release")
        self.assertEqual("await release", self.t()["done"]["release"]["text"])

    def test_terminal_timestamps_and_recovery(self):
        self.send("auto", auto=True)
        queued = self.store.view()["runs"][0]
        self.send("stop", run=queued["id"])
        self.assertIsNotNone(self.store.view()["runs"][0]["ended"])
        self.assertFalse(self.store.live(self.id))
        pm = self.launch("pm")
        self.store.recover()
        self.assertFalse(self.t()["auto"])
        self.send("reconcile", run=pm["id"], confirmed=True)
        self.assertTrue(all(r["ended"] for r in self.store.view()["runs"]))
        self.do("pm")
        self.assertIsNone(self.store.reserve())

    def test_rework_keeps_source_and_does_not_broadcast_review(self):
        self.build()
        candidate = self.t()["candidate"]
        self.send(
            "reject",
            step="qa",
            text="local evidence",
            reviewer="QA",
            lane="core",
            instruction="fix edge case",
        )
        self.send("ask", roles=["design"], text="status?")
        chat = self.store.reserve()
        self.assertNotIn("local evidence", chat["input"])
        self.assertNotIn("fix edge case", chat["input"])
        self.store.started(chat["id"], 1)
        self.finish(chat)
        r = self.launch("core")
        ctx = json.loads(r["input"])
        self.assertEqual(candidate, ctx["candidate"])
        self.assertEqual("new data", ctx["files"]["a.py"])
        self.assertEqual("fix edge case", ctx["feedback"])
        self.assertNotIn("local evidence", r["input"])
        task = self.store.view()["tasks"][0]
        self.assertNotIn("files", task["rework"]["core"])
        archived = next(e for e in task["events"] if e.get("archived"))
        self.assertIn("+new data", self.store.archived_patch(archived["seq"]))
        self.finish(r)
        self.send("integrate")
        self.assertIn("+revised data", self.t()["done"]["integrate"]["patch"])

    def test_chat_reads_only_previous_same_thread_replies_on_claim(self):
        self.send("ask", roles=["design"], text="private")
        self.send("ask", roles=["design", "qa"], text="discussion")
        self.send("ask", roles=["design"], text="private follow up")
        for previous, answer in [
            ([], "private 1"),
            ([], "group 1"),
            (["group 1"], "qa 1"),
            (["private 1"], "private 2"),
        ]:
            r = self.store.reserve()
            self.assertEqual(previous, [m["answer"] for m in json.loads(r["input"])["history"]])
            self.store.started(r["id"], 42)
            self.store.finish(r["id"], answer)

    def test_rework_reverting_entire_lane_is_retryable(self):
        self.build()
        self.send("reject", step="qa", text="evidence", reviewer="QA", lane="core", instruction="fix")
        r = self.launch("core")
        self.assertEqual("failed", self.store.finish(r["id"], '{"files":{"a.py":"old"}}'))
        self.assertIn("基线", self.t()["problems"]["core"])
        self.assertIn("core", self.t()["rework"])
        self.do("core")
        self.send("integrate")
        self.assertEqual(2, self.t()["round"])

    def test_resuming_discussion_preserves_speaker_order(self):
        self.send("ask", roles=["design", "qa"], text="group")
        a, b = self.t()["messages"]
        self.store.recover()
        with self.assertRaises(ValueError):
            self.send("resume", run=b["id"])
        self.send("resume", run=a["id"])
        self.send("resume", run=b["id"])
        first = self.store.reserve()
        self.assertEqual(first["id"], a["id"])
        self.store.started(a["id"], 1)
        self.store.finish(a["id"], "design answer")
        self.assertEqual(json.loads(self.store.reserve()["input"])["history"][0]["answer"], "design answer")

    def test_inflight_compatible_core_survives_revision(self):
        self.plan()
        r = self.launch("core")
        self.proposal()
        self.send("adopt", keep=True)
        self.assertEqual("returned", self.finish(r))
        self.assertEqual(2, self.t()["rev"])
        self.assertEqual(1, self.t()["done"]["core"]["revision"])
        self.assertIn("pm report", self.t()["done"]["pm"]["text"])
        self.assertNotIn("handoff", self.t()["done"])

    def test_head_drift_is_quarantined(self):
        r = self.launch("pm")
        git(self.root, "commit", "--allow-empty", "-m", "new")
        self.assertEqual("stale", self.finish(r))
        self.assertNotIn("pm", self.t()["done"])
        self.assertIn("pm", self.t()["problems"])

    def test_stopped_run_is_not_a_result(self):
        r = self.launch("pm")
        self.send("stop", run=r["id"])
        self.assertEqual("cancelled", self.finish(r))
        self.assertFalse(self.t()["done"])
        self.assertFalse(self.finish(r))

    def test_out_of_scope_and_invalid(self):
        for name in (".env", "../outside", "a.py", "A.py", "dir/../x", "x.pem", "a.py/child"):
            with self.assertRaises(ValueError):
                self.create(ui=[name])
        for text in ("{}", '{"files":{"a.py":"same"}}', '{"files":{"other":"content"}}'):
            with self.assertRaises(ValueError):
                output_for("core", text, dict(files={"a.py": "same"}))
        self.assertNotIn("before", self.store.view()["tasks"][0])

    def test_scheduler_is_idle_until_enabled_and_waits_for_approval(self):
        class Fake:
            def call(self, tool, stage, context, run, started, stop):
                started(321)
                return demo_transport(stage, context), "fake"

        host = fs_team.Host(self.store, Fake())
        host.start()
        self.addCleanup(host.close)
        self.assertFalse(self.store.view()["runs"])
        host.command(dict(op="auto", auto=True, request="enable", id=self.id, rev=1, seq=self.t()["seq"]))
        until = time.monotonic() + 5
        while "approve" not in self.store.view()["tasks"][0]["ready"] and time.monotonic() < until:
            time.sleep(0.01)
        view = self.store.view()
        self.assertEqual(["approve"], view["tasks"][0]["ready"])
        self.assertEqual([("design", "returned"), ("pm", "returned")],
                         [(r["stage"], r["status"]) for r in view["runs"]])

    def test_scheduler_completes_101_distinct_requests_once_each(self):
        calls = []

        class Fake:
            def call(self, tool, stage, context, run, started, stop):
                started(321)
                calls.append(run)
                return "reply", "fake"

        host = fs_team.Host(self.store, Fake())
        host.start()
        self.addCleanup(host.close)
        for n in range(101):
            payload = dict(op="ask", id=self.id, rev=1, roles=["pm"], text=f"status {n}", request=f"ask-{n}")
            host.command(payload)
        host.command(payload)  # Replay the final request without another dispatch.
        until = time.monotonic() + 15
        while time.monotonic() < until:
            counts = self.store.summary()
            if not (counts["queued"] or counts["running"]):
                break
            time.sleep(0.01)
        runs = self.store.view()["runs"]
        self.assertEqual(101, len(runs))
        self.assertEqual({"returned"}, {r["status"] for r in runs})
        self.assertEqual([r["id"] for r in reversed(runs)], calls)

    def test_scheduler_stop_signals_transport_and_discards_late_reply(self):
        running = threading.Event()
        stopped = threading.Event()

        class Fake:
            def call(self, tool, stage, context, run, started, stop):
                started(321)
                running.set()
                if stop.wait(5):
                    stopped.set()
                return "late reply", "fake"

        host = fs_team.Host(self.store, Fake())
        host.start()
        self.addCleanup(host.close)
        host.command(dict(op="ask", id=self.id, rev=1, roles=["pm"], text="status?", request="ask"))
        self.assertTrue(running.wait(3))
        view = self.store.view()
        host.command(dict(op="stop", id=self.id, rev=1, seq=view["tasks"][0]["seq"],
                          run=view["runs"][0]["id"], request="stop"))
        self.assertTrue(stopped.wait(3))
        until = time.monotonic() + 3
        while self.store.summary()["running"] and time.monotonic() < until:
            time.sleep(0.01)
        view = self.store.view()
        self.assertEqual(["cancelled"], [r["status"] for r in view["runs"]])
        self.assertNotIn("answer", view["tasks"][0]["messages"][0])

    def test_team_cli_requires_explicit_execution_and_rejects_old_grants(self):
        args = ["--project", str(self.root), "--no-open"]
        with patch("fs_team.project_store") as project, patch("fs_team.serve"), patch("fs_team.Host") as host, \
                patch("fs_team.Transport") as transport, patch("builtins.print"):
            project.return_value.__enter__.return_value = self.store
            fs_team.main(args)
            transport.assert_not_called()
            host.assert_called_once_with(self.store, None)
            fs_team.main(args + ["--execute"])
            host.assert_called_with(self.store, transport.return_value)
            for flags in ([], ["--execute"]):
                with patch("sys.stderr"), self.assertRaises(SystemExit) as err:
                    fs_team.main(args + flags + ["--max-calls", "10"])
                self.assertEqual(2, err.exception.code)
            self.assertEqual(2, project.call_count)

    def test_owner_lock(self):
        with patch.dict(os.environ, RELAYCOMB_CONFIG_DIR=str(self.root.parent / "config")):
            with fs_team.project_store(self.root):
                with self.assertRaises(ValueError):
                    with fs_team.project_store(self.root):
                        self.fail("second host")

    def test_http_isolation(self):
        host = fs_team.Host(self.store)
        server = fs_team.serve(host)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)

        def call(path, key="", body=None, **headers):
            conn = http.client.HTTPConnection(server.authority, timeout=4)
            headers.update({"Authorization": "Bearer " + key, "Content-Type": "application/json"})
            conn.request("POST" if body else "GET", path, json.dumps(body) if body else None, headers)
            response = conn.getresponse()
            raw = response.read()
            conn.close()
            return response.status, raw

        origin = "http://" + server.authority
        self.assertEqual(call("/state")[0], 403)
        self.assertEqual(call("/state", server.owner, Host="elsewhere")[0], 403)
        for path in ("/", "/app.css", "/client.js", "/delivery.js", "/delivery.css", "/marked.esm.js", "/Marked-LICENSE.txt", "/ask.css", "/ask.js", "/ask-data.js", "/graph.js", "/graph.css"):
            status, raw = call(path)
            self.assertEqual(status, 200)
            self.assertNotIn(server.owner.encode(), raw)
        viewer = json.loads(call("/state", server.viewer)[1])
        self.assertFalse(viewer["writable"])
        self.assertFalse(viewer["execute"])
        for path in ("/state", "/summary"):
            status, raw = call(path, server.owner)
            self.assertEqual(status, 200)
            data = json.loads(raw)
            self.assertEqual(0, data["queued"])
            self.assertNotIn("remaining", data)
            self.assertNotIn("freeCalls", data)
        self.assertEqual(call("/state", server.viewer, **{"If-None-Match": viewer["version"]})[0], 304)
        self.assertEqual(call("/archive/1")[0], 403)
        self.assertNotIn(b"<!--symbols-->", call("/")[1])
        self.assertEqual(call("/command", server.viewer, {"op": "trial"}, Origin=origin)[0], 403)
        self.assertEqual(call("/command", server.owner, {"op": "trial"})[0], 403)
        self.assertEqual(
            call("/command", server.owner, {"op": "trial", "text": "设计和QA并行"}, Origin=origin)[0], 200
        )
        t = self.t()
        cmd = dict(id=self.id, rev=t["rev"], seq=t["seq"], op="run", step="pm", request="r")
        self.assertEqual(call("/command", server.owner, cmd, Origin=origin)[0], 400)
        self.assertIsNone(self.store.reserve())
