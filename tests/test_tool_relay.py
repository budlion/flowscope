"""Synthetic cross-tool calls through the v3 reporter, SQLite relay and reader."""
from contextlib import closing
import json
from pathlib import Path
import sqlite3
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'src'))
import fs_hosted
import fs_reporter as reporter
import fs_server
import fs_sync
import monitor


STAMP = "2026-01-01T00:00:00Z"


def node(path, role, state):
    return dict(path=path, role=role, nick="PRIVATE-NAME", model="PRIVATE-MODEL",
                last=STAMP, start=STAMP, state=state, tools=0, session="PRIVATE-SESSION")


def edge(kind, source, destination):
    return dict(time=STAMP, kind=kind, src=source, dst=destination,
                text="PRIVATE-COMMAND --resume PRIVATE-ID", output="PRIVATE-RESULT")


class ToolRelayTests(unittest.TestCase):
    def setUp(self):
        self.row = dict(id="PRIVATE-TASK", runtime="codex", title="测试", cwd="/PRIVATE-CWD",
                        active=True, count=1, start=STAMP, last=STAMP)
        self.root = "/root"
        self.a = self.root + "/PRIVATE-A"
        self.b = self.a + "/PRIVATE-B"
        self.c = self.a + "/PRIVATE-C"
        self.d = self.root + "/PRIVATE-D"
        self.detail = dict(
            nodes=[node(self.root, "worker", "运行中"), node(self.a, "cli-linked:claude", "已返回"),
                   node(self.b, "cli:codex", "已返回"), node(self.c, "cli:antigravity", "失败"),
                   node(self.d, "cli:gemini", "已请求")],
            events=[edge("调用", self.root, self.a), edge("调用", self.a, self.b),
                    edge("返回", self.b, self.a), edge("调用", self.a, self.c),
                    edge("调用失败", self.c, self.a), edge("返回", self.a, self.root),
                    edge("调用", self.root, self.d)])

    def project(self, include_content=False, summaries=False):
        row, detail = reporter.task_snapshot(self.row, self.detail, include_content,
                                              reporter.MAX_BYTES, summaries)
        packet = dict(device="sample", seq=1, rows=[row], details={row["id"]: detail})
        fs_server.validate(packet)
        raw = reporter.encoded(packet)
        self.assertNotIn(b"PRIVATE", raw)
        with closing(sqlite3.connect(":memory:")) as db:
            db.execute(fs_server.SCHEMA)
            db.execute(fs_server.NAME_SCHEMA)
            with db:
                db.executemany("INSERT INTO peers(device,label,key_hash) VALUES(?,?,?)",
                               [("", "", b"reader"), ("sample", "Sample", b"writer")])
            self.assertEqual(fs_server.publish(db, "sample", b"writer", raw)[0], 200)
            code, response, tag = fs_server.read_all(db, b"reader", "")
            self.assertEqual(code, 200)
            self.assertEqual(fs_server.read_all(db, b"reader", tag)[0], 304)
        devices = fs_sync.decode(json.loads(response), "all")
        self.assertEqual(devices["sample"][-1][row["id"]], detail)
        hosted = fs_hosted.Snapshot(devices, set(), 1)
        overview = json.loads(monitor.dashboard(hosted, "@all:"))
        paths = {n["path"] for n in overview["nodes"]}
        for event in overview["events"]:
            self.assertIn(event["src"], paths)
            self.assertIn(event["dst"], paths)
        return row, detail

    def test_nested_calls_and_results_in_all_privacy_modes(self):
        for mode in ({}, {"summaries": True}, {"include_content": True}):
            with self.subTest(mode=mode):
                row, detail = self.project(**mode)
                self.assertEqual(row["count"], 5)
                self.assertFalse(row["truncated"])
                nodes, events = detail["nodes"], detail["events"]
                self.assertEqual([n["role"] for n in nodes], [n["role"] for n in self.detail["nodes"]])
                self.assertEqual([n["state"] for n in nodes], [n["state"] for n in self.detail["nodes"]])
                self.assertEqual([n["nick"] for n in nodes[1:]],
                                 ["Claude Code", "Codex", "Antigravity", "Gemini CLI"])
                paths = {a["path"]: b["path"] for a, b in zip(self.detail["nodes"], nodes)}
                self.assertEqual([(e["kind"], e["src"], e["dst"]) for e in events], [
                    (e["kind"], paths[e["src"]], paths[e["dst"]]) for e in self.detail["events"]])
                self.assertEqual(events[-1]["text"], "Gemini CLI")

    def test_real_parser_projects_anonymous_links_even_in_full_content_mode(self):
        def line(kind, **extra):
            return json.dumps(dict(timestamp=STAMP, type="response_item",
                                   payload=dict(type=kind, **extra))) + "\n"

        with tempfile.TemporaryDirectory() as tmp, patch.multiple(
                monitor, HOME=Path(tmp), CLAUDE_HOME=Path(tmp)/"claude", RUNTIME="all"):
            logs = Path(tmp) / "sessions"
            logs.mkdir()
            (logs / "rollout-example.jsonl").write_text(
                line("session_meta", id="PRIVATE-SESSION", cwd="/PRIVATE-PATH") +
                line("task_started", turn_id="PRIVATE-TURN") +
                line("message", role="user", content=[dict(text="Review")]) +
                line("function_call", name="exec_command", call_id="PRIVATE-CALL",
                     arguments=json.dumps(dict(cmd="/PRIVATE/bin/claude -p 'Check PRIVATE.py'"))) +
                line("function_call_output", call_id="PRIVATE-CALL",
                     output="Process exited with code 0\nOutput:\nPRIVATE-RESULT"))
            store = monitor.Store()
            store.scan()
            for content, summaries in [(False, False), (False, True), (True, False)]:
                packet, omitted = reporter.snapshot(store, "sample", None, content, summaries)
                self.assertEqual(omitted, 0)
                fs_server.validate(dict(packet, seq=1))
                self.assertNotIn(b"PRIVATE", reporter.encoded(packet))
                detail = next(iter(packet["details"].values()))
                self.assertEqual(detail["nodes"][-1]["role"], "cli:claude")
                self.assertEqual([e["kind"] for e in detail["events"] if e["dst"]], ["调用", "返回"])

    def test_unknown_cli_and_misattributed_result_are_not_forwarded(self):
        self.detail["nodes"][-1]["role"] = "cli:gemini:PRIVATE"
        self.detail["events"].append(edge("返回", self.b, self.root))
        row, detail = self.project(include_content=True)
        self.assertTrue(row["truncated"])
        self.assertNotIn("role", detail["nodes"][-1])
        self.assertEqual(detail["nodes"][-1]["state"], "未知")
        self.assertEqual(len(detail["events"]), 6)

    @patch.object(reporter, "MAX_NODES", 2)
    def test_truncated_tool_events_never_point_to_dropped_nodes(self):
        row, detail = self.project()
        self.assertTrue(row["truncated"])
        self.assertEqual(row["count"], 5)
        self.assertEqual(len(detail["nodes"]), 2)
        self.assertEqual([e["kind"] for e in detail["events"]], ["调用", "返回"])
