"""Synthetic fixtures only. No developer sessions are read."""
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))
import monitor


def line(kind, **data):
    top = {"session_meta": "session_meta", "task_started": "event_msg",
           "task_complete": "event_msg", "token_count": "event_msg"}
    return json.dumps(dict(timestamp="2026-01-01T00:00:00.000Z",
                           type=top.get(kind, "response_item"),
                           payload=dict(type=kind, **data))) + "\n"


class CollectorTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        home = Path(temp.name)
        sessions = home / "sessions"
        sessions.mkdir()
        override = patch.object(monitor, "HOME", home)
        override.start()
        self.addCleanup(override.stop)
        self.log = sessions / "rollout-root.jsonl"
        self.log.write_text(line("session_meta", id="root", cwd="/example") +
                            line("task_started", turn_id="a"))
        self.store = monitor.Store()
        self.store.scan()

    def append(self, text):
        with self.log.open("a") as out:
            out.write(text)
        self.store.scan()

    def test_partial_line_and_cache(self):
        before = self.store.data("root_a")
        self.append(line("task_complete").rstrip())
        self.assertEqual(before, self.store.data("root_a"))
        self.append("\n")
        self.assertEqual(self.store.detail("root_a")["nodes"][0]["state"], "完成")

    def test_task_boundaries_and_encryption(self):
        self.append(line("task_complete") + line("task_started", turn_id="b"))
        source = dict(subagent=dict(thread_spawn=dict(
            parent_thread_id="root", agent_path="/root/review")))
        child = self.log.with_name("rollout-child.jsonl")
        child.write_text(line("session_meta", id="c", cwd="/example", source=source) +
                         line("task_started", turn_id="x", root_turn_id="a") +
                         line("agent_message", author="/root", recipient="/root/review",
                              content=[dict(type="input_text", text="Message Type: NEW_TASK\nPayload:"),
                                       dict(type="encrypted_content", encrypted_content="PRIVATE_TEST")]))
        self.store.scan()
        self.assertEqual(len(self.store.detail("root_a")["nodes"]), 2)
        self.assertEqual(len(self.store.detail("root_b")["nodes"]), 1)
        event = self.store.detail("root_a")["events"][-1]
        self.assertEqual((event["kind"], event["dst"]), ("派工", "/root/review"))
        self.assertIn("已加密", event["text"])
        self.assertNotIn(b"PRIVATE_TEST", self.store.data("root_a"))

    def test_mcp_default_and_read_only(self):
        result = monitor.mcp(dict(id=1, method="tools/call", params=dict(name="show_flow")), self.store)
        self.assertEqual(result["result"]["_meta"]["task_id"], "root_a")
        self.assertTrue(all(t["annotations"]["readOnlyHint"] for t in monitor.TOOLS))
        self.assertIn("await embedded(key)", monitor.widget())
        self.assertNotIn("/*BOOT*/startLocal()", monitor.widget())

    def test_untrusted_text_and_skipped_items(self):
        self.append("invalid\n" + line("reasoning", text="PRIVATE_TEST") +
                    line("function_call_output", output="PRIVATE_TEST") +
                    line("function_call", name="exec", arguments="PRIVATE_TEST"))
        self.assertNotIn(b"PRIVATE_TEST", self.store.data("root_a"))
        self.assertNotIn("example_123", monitor.clip("Bearer example_123"))

    def test_ssh_alias(self):
        self.assertIn("-oStrictHostKeyChecking=yes", monitor.ssh("example", "--pipe"))
        with self.assertRaises(ValueError):
            monitor.ssh("-invalid", "--pipe")

    def test_bundles_in_sync(self):
        for file in ("index.html", "monitor.py", "bridge.js"):
            self.assertEqual((ROOT / "src" / file).read_bytes(),
                             (ROOT / "plugins/flowscope" / file).read_bytes())

    def test_generic_filter(self):
        def task(project):
            req = dict(id=1, method="tools/call",
                       params=dict(name="show_flow", arguments=dict(project=project)))
            return monitor.mcp(req, self.store)["result"]["_meta"]["task_id"]
        self.assertEqual(task("EXAMPLE"), "root_a")
        self.assertEqual(task("missing"), "")

    def test_theme_and_plugin_bootstrap(self):
        html = monitor.widget()
        self.assertIn("renderDial", html)
        self.assertIn("prefers-reduced-motion", html)
        self.assertIn("ui/initialize", html)
        self.assertNotIn("/*BOOT*/", html)
        self.assertNotIn("/*READ*/", html)
