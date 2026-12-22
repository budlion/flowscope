"""Local synthetic delivery fixtures. Stub GitHub and the reporter transport."""
from contextlib import redirect_stdout, redirect_stderr
from io import StringIO
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
import fs_engineering as engineering
import fs_ops
import fs_reporter
import fs_server
import fs_sync
import monitor


def event(kind, **data):
    return json.dumps({"type": "session_meta" if kind == "session_meta" else "event_msg",
                       "timestamp": "2026-01-02T12:00:00Z", "payload": dict(type=kind, **data)}) + "\n"


class DeliveryCapture(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()
        self.repo = self.root / "PRIVATE-repository"
        self.repo.mkdir()
        self.logs = self.root / "codex" / "sessions"
        self.logs.mkdir(parents=True)
        self.key = fs_sync.task_id("PRIVATE_a")
        self.report = self.root / "PRIVATE.json"
        self.args = ["--auto", "--repo", str(self.repo)]
        for context in (
            patch.dict(os.environ, CODEX_HOME=str(self.logs.parent), CLAUDE_CONFIG_DIR=str(self.root/"claude"),
                       RELAYCOMB_CONFIG_DIR=str(self.root/"config"), DSH_HOME=str(self.root/"dsh")),
            patch.multiple(monitor, HOME=self.logs.parent, CLAUDE_HOME=self.root/"claude", RUNTIME="all"),
            patch.object(engineering, "_gh_json", side_effect=AssertionError("unexpected network")),
            redirect_stdout(StringIO()), redirect_stderr(StringIO())
        ):
            context.__enter__()
            self.addCleanup(context.__exit__, None, None, None)
        self.git("init")
        self.file = self.repo / "PRIVATE.txt"
        self.file.write_text("a\n")
        self.git("add", self.file.name)
        self.git("commit", "-m", "PRIVATE")
        self.sha = self.git("rev-parse", "HEAD")
        self.session("PRIVATE", self.repo)

    def session(self, name, cwd):
        path = self.logs / ("rollout-" + name + ".jsonl")
        path.write_text(event("session_meta", id=name, cwd=str(cwd)) + event("task_started", turn_id="a"))
        return path

    def git(self, *args):
        return subprocess.run(["git", "-C", str(self.repo), "-c", "user.name=Synthetic",
                               "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgsign=false",
                               "-c", "core.hooksPath=/dev/null", *args],
                              text=True, capture_output=True, check=True).stdout.strip()

    def capture(self, *args):
        self.assertEqual(fs_ops.main(self.args + list(args)), 0)
        item = fs_ops.records()[self.key]
        self.assertTrue(fs_ops.valid(item))
        for forbidden in ("PRIVATE", str(self.root), self.sha, self.key):
            self.assertNotIn(forbidden, json.dumps(item))
        return item

    def test_one_active_exact_workspace_and_explicit_override(self):
        self.session("nested", self.repo/"subdirectory")
        self.session("outside", self.root)
        with self.assertRaises(ValueError):
            self.capture("--task", fs_sync.task_id("outside_a"))
        self.assertFalse(fs_ops.records())
        item = self.capture()
        self.assertEqual(item["commit"], self.sha[:12])
        self.assertEqual(item["automation"]["binding"], "active")
        self.assertEqual(item["automation"]["report"], "off")
        self.assertNotIn("outcome", item)
        self.assertNotIn("github", item)
        self.session("second", self.repo)
        with self.assertRaises(ValueError):
            self.capture()
        self.assertEqual(fs_ops.records(), {self.key: item})
        self.assertEqual(self.capture("--task", self.key)["automation"]["binding"], "selected")
        store = monitor.Store(fs_sync.LocalNames())
        store.scan()
        self.assertEqual([r["id"] for r in store.rows if "ops" in r], ["PRIVATE_a"])

    def test_watch_does_not_switch_tasks_or_mix_commits(self):
        def change_task(_):
            with (self.logs / "rollout-PRIVATE.jsonl").open("a") as log:
                log.write(event("task_complete", turn_id="a"))
            self.session("other", self.repo)
        # Patching time.sleep globally can trigger the change while Git is still
        # running, since subprocess also sleeps when waiting with a timeout.
        with patch.object(fs_ops, "time", wraps=fs_ops.time) as clock:
            clock.sleep.side_effect = change_task
            with self.assertRaisesRegex(ValueError, "Active task changed"):
                self.capture("--watch", "60")
            clock.sleep.assert_called_once_with(60)
        self.assertEqual(list(fs_ops.records()), [self.key])
        original = fs_ops.records()
        with patch.object(engineering, "_head", side_effect=[self.sha, "e"*40]), self.assertRaises(ValueError):
            self.capture("--task", self.key)
        self.assertEqual(fs_ops.records(), original)

    def test_selected_watch_stops_at_new_revision(self):
        def change_head(_):
            self.git("commit", "--allow-empty", "-m", "another task")
        with patch.object(fs_ops, "time", wraps=fs_ops.time) as clock:
            clock.sleep.side_effect = change_head
            with self.assertRaisesRegex(ValueError, "HEAD changed for a selected task"):
                self.capture("--watch", "60", "--task", self.key)
            clock.sleep.assert_called_once_with(60)
        self.assertEqual(fs_ops.records()[self.key]["commit"], self.sha[:12])
        self.assertNotEqual(self.git("rev-parse", "HEAD"), self.sha)

    def test_report_and_workflows_require_explicit_opt_in(self):
        for args in [["--auto"], ["--task", self.key, "--report", str(self.report)],
                     self.args + ["--build-workflow", "2"], self.args + ["--github", "--test-workflow", "0"]]:
            with self.assertRaises(SystemExit):
                fs_ops.main(args)
        self.assertFalse(fs_ops.records())
        self.report.write_text(json.dumps(dict(task=self.key, revision=self.sha, build="failure")))
        self.assertEqual(self.capture()["automation"]["checks"], {})

    def test_report_replaced_on_revision_change_and_manual_compatibility(self):
        checks = dict(ci="success", passed=3, total=4, build="failure", deployment="pending", artifacts=1)
        self.report.write_text(json.dumps(dict(task=self.key, revision=self.sha, **checks)))
        args = ["--report", str(self.report)]
        item = self.capture(*args)
        self.assertEqual(item["automation"]["checks"], checks)
        self.assertNotIn("outcome", item)
        fs_ops.main(["--task", self.key, "--tests", "4/4", "--outcome", "accepted", "--cleaned",
                     "--cost", "2", "--currency", "USD"])
        previous = fs_ops.records()[self.key]
        self.assertEqual(previous["passed"], 4)
        self.assertEqual(previous["automation"]["checks"]["passed"], 3)
        self.git("commit", "--allow-empty", "-m", "next")
        update = self.capture(*args)
        self.assertEqual(update["automation"]["report"], "revision")
        self.assertEqual(update["automation"]["checks"], {})
        self.assertEqual(update["cost"], 2)
        self.assertFalse({"outcome","cleaned","passed","total"} & set(update))
        fs_ops.main(["--task", self.key, "--repo", str(self.repo)])
        self.assertNotIn("automation", fs_ops.records()[self.key])
        self.assertTrue(fs_ops.valid({"passed": 3, "total": 3}))

    def test_mismatched_partial_and_unsafe_reports(self):
        def check(state):
            self.assertEqual(fs_ops._report(self.report, self.key, self.sha), (state, {}))
        check("missing")
        base = dict(task=self.key, revision=self.sha, build="success")
        for fields, state in [
            (dict(task="f"*32), "task"), (dict(revision=self.sha[:12]+"f"*28), "revision"),
            (dict(revision=self.sha[:12]), "invalid"), (dict(build="cancelled"), "invalid"),
            (dict(url="PRIVATE"), "invalid"), (dict(outcome="accepted"), "invalid"),
            (dict(artifacts=True), "invalid"), (dict(total=1), "invalid"),
            (dict(total=1, passed=2), "invalid"), (dict(tests="success", passed=0, total=1), "invalid")
        ]:
            self.report.write_text(json.dumps(dict(base, **fields)))
            check(state)
        for text in ('{"build":', json.dumps(base)[:-1]+',"task":"'+self.key+'"}', json.dumps(base)+" "*16384):
            self.report.write_text(text)
            check("invalid")
        link = self.root / "linked"
        link.write_text(json.dumps(base))
        self.report.unlink()
        self.report.symlink_to(link)
        check("invalid")
        self.report.unlink()
        os.mkfifo(self.report)
        check("invalid")

    def test_unknown_does_not_replace_missing_checks_with_success(self):
        self.report.write_text(json.dumps(dict(task=self.key, revision=self.sha, build="success")))
        args = ["--report", str(self.report)]
        self.assertEqual(self.capture(*args)["automation"]["checks"], {"build":"success"})
        self.report.write_text('{"build":')
        invalid = self.capture(*args)["automation"]
        self.assertEqual(invalid["report"], "invalid")
        self.assertEqual(invalid["checks"], {})
        self.report.unlink()
        self.assertEqual(self.capture(*args)["automation"]["report"], "missing")
        with patch.object(engineering, "_gh_json", return_value={"total_count":200, "artifacts":[]}):
            self.assertEqual(engineering._artifacts(self.repo, "fixture", self.sha), (None, False))
        with patch.object(engineering, "_gh_json", return_value={"total_count":0, "artifacts":[]}):
            self.assertEqual(engineering._artifacts(self.repo, "fixture", self.sha), (0, False))

    def test_unmerged_files_distinct_from_worktree_overlap(self):
        self.git("checkout", "-b", "side")
        self.file.write_text("b\n")
        self.git("commit", "-am", "left")
        self.git("checkout", "--detach", self.sha)
        self.file.write_text("c\n")
        self.git("commit", "-am", "right")
        with self.assertRaises(subprocess.CalledProcessError):
            self.git("merge", "side")
        before = self.git("status", "--porcelain")
        item = self.capture()
        self.assertEqual(item["automation"]["unmerged"], 1)
        self.assertEqual(item["conflicts"], 0)
        self.assertEqual(before, self.git("status", "--porcelain"))

    def test_github_exact_sha_workflows_and_nonexpired_artifacts(self):
        other = self.sha[:12]+"b"*28
        def fake_gh(cwd, *args):
            self.assertEqual(cwd, self.repo)
            if args[0] == "run":
                self.assertIn(self.sha, args)
                return [dict(headSha=sha, workflowDatabaseId=workflow, status="completed", conclusion=state)
                        for sha, workflow, state in [(self.sha, 2, "success"), (self.sha, 3, "cancelled"),
                                                     (other, 3, "failure")]]
            endpoint = args[1]
            if endpoint.endswith("/pulls"):
                return [dict(head={"sha": other}, number=7), dict(head={"sha": self.sha}, number=9)]
            if "artifacts?" in endpoint:
                return dict(total_count=300, artifacts=[
                    dict(workflow_run={"head_sha": sha}, id=i, expired=expired, name="PRIVATE")
                    for i, sha, expired in [(1, self.sha, False), (2, other, False), (3, self.sha, True)]])
            if "deployments?" in endpoint:
                return [dict(sha=self.sha, id=1, environment="PRIVATE"), dict(sha=other, id=2)]
            if "/1/statuses?" in endpoint:
                return [dict(state="failure")]
            self.fail("unexpected query")
        with patch.object(engineering, "_gh_json", side_effect=fake_gh):
            item = self.capture("--github", "--test-workflow", "2", "--build-workflow", "3")
        self.assertEqual(item["github"], dict(ci="unknown", deployment="failure", pr=9, release=None))
        self.assertEqual(item["automation"]["actions"],
                         dict(tests="success", build="unknown", artifacts=1, partial=True))
        with patch.object(engineering, "_gh_json", return_value=None):
            unknown = self.capture("--github", "--build-workflow", "3")
        self.assertIsNone(unknown["automation"]["actions"]["artifacts"])
        self.assertEqual(unknown["automation"]["actions"]["build"], "unknown")
        self.assertEqual(unknown["github"]["deployment"], "unknown")
        self.assertNotIn("github", self.capture())

    def test_opt_in_reporter_and_wire_validation(self):
        item = self.capture()
        for share in (False, True):
            cfg = dict(device="box", projects=[str(self.repo)], share_operations=share)
            with patch.object(fs_reporter, "load_config", return_value=cfg), patch.object(
                fs_reporter, "exchange", side_effect=lambda cfg, body: (200, {"seq":body["seq"]}, "")
            ) as exchange:
                self.assertTrue(fs_reporter.Reporter(cfg).tick(0))
                packet = exchange.call_args.args[1]
            fs_server.validate(packet)
            self.assertEqual("ops" in packet["rows"][0], share)
            self.assertNotIn("PRIVATE", json.dumps(packet))
        device = dict(packet, label="Unit", seen=0)
        self.assertEqual(fs_sync.decode({"devices":[device]}, "all")["box"][3][0]["ops"], item)
        for malicious in [dict(checks={"build":"success"}), dict(private="url"), dict(at=True),
                          dict(report="matched", checks={"path":"PRIVATE"}), dict(unmerged=-1)]:
            packet["rows"][0]["ops"] = dict(item, automation=dict(item["automation"], **malicious))
            with self.assertRaises(ValueError):
                fs_server.validate(packet)
            with self.assertRaises(ValueError):
                fs_sync.decode({"devices":[device]}, "all")
