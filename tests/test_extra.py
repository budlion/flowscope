"""Synthetic records matching DSH session JSONL and AGY headless stream-json."""
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'src'))
import fs_extra
import monitor


def lines(*events):
    return b"".join(json.dumps(e).encode() + b"\n" for e in events)


def dsh_event(seq, kind, **data):
    return dict(type=kind, seq=seq, time=1767225600000+seq*1000, data=data)


def dsh_header(version=3):
    return dict(type="session", id="SYNTHETIC", version=version, cwd="/example",
                isSeeded=False, delegationDepth=0, createdAt=1767225600000)


def start():
    return lines(dsh_event(0, "turn/start", turn=1),
                 dsh_event(1, "user/message", role="user", content=[dict(type="text", text="Verify")]),
                 dsh_event(2, "tool/call", turn=1, step=1, name="bash", callId="tool-1",
                           arguments=json.dumps(dict(command="claude -p 'PRIVATE'"))))


def finish():
    return lines(dsh_event(3, "tool/result", turn=1, step=1,
                           message=dict(role="tool", toolCallId="tool-1", content="PRIVATE")),
                 dsh_event(4, "turn/end", turn=1, reason=dict(kind="completed")))


def agy_step(index, state, **extra):
    return dict(event="step_update", step_update=dict(conversation_id="ag", step_index=index,
                                                     state=state, **extra))


class ExtraTests(unittest.TestCase):
    def setUp(self):
        td = tempfile.TemporaryDirectory()
        self.addCleanup(td.cleanup)
        self.root = Path(td.name)
        self.config = self.root/"config"
        self.sessions = self.root/"sessions"/"project"/"id"
        self.sessions.mkdir(parents=True)
        self.imports = self.config/"imports"
        for name in ("dsh", "antigravity"):
            (self.imports/name).mkdir(parents=True)
        env = patch.dict(os.environ, DSH_HOME=td.name, RELAYCOMB_CONFIG_DIR=str(self.config),
                         CODEX_HOME=str(self.root/"codex"), CLAUDE_CONFIG_DIR=str(self.root/"claude"))
        env.start()
        self.addCleanup(env.stop)
        self.extra = fs_extra.Extra()

    def projection(self):
        (row, group), = self.extra.groups()
        store = monitor.Store()
        store.groups = {row['id']: group}
        data = store.detail(row['id'])
        self.assertNotIn("PRIVATE", json.dumps(data))
        return row, data

    def test_dsh_canonical_generation_partial_line_and_removal(self):
        (self.sessions/"session.jsonl").write_bytes(lines(dsh_header(0)) + start() + finish())
        log = self.sessions/"session.v3.jsonl"
        log.write_bytes(lines(dsh_header()) + b"broken\n" + start() + finish()[:12])
        self.assertTrue(self.extra.scan("all"))
        self.assertFalse(self.extra.scan("all"))
        row, data = self.projection()
        self.assertEqual(row['title'], 'Verify')
        self.assertEqual(row['runtime'], 'dsh')
        self.assertEqual(data['nodes'][1]['state'], "已请求")
        with log.open('ab') as fp:
            fp.write(finish()[12:])
        self.assertTrue(self.extra.scan("dsh"))
        newer, data = self.projection()
        self.assertEqual(newer['id'], row['id'])
        self.assertFalse(newer['active'])
        self.assertEqual(data['nodes'][1]['state'], "已返回")
        self.assertEqual([e['kind'] for e in data['events'] if e['dst']], ["调用", "返回"])
        self.assertTrue(self.extra.scan("claude"))
        self.assertFalse(list(self.extra.groups()))

    def test_dsh_import_rotation_and_symlinks(self):
        log = self.imports/"dsh"/"example.jsonl"
        log.write_bytes(lines(dsh_header()) + start())
        self.extra.scan("all")
        self.assertTrue(self.projection()[0]["active"])
        log.write_bytes(b"{}\n")
        self.assertTrue(self.extra.scan("all"))
        self.assertFalse(list(self.extra.groups()))
        hidden = self.root/"ignored.jsonl"
        hidden.write_bytes(lines(dsh_header()) + start())
        (self.imports/"dsh"/"link.jsonl").symlink_to(hidden)
        self.extra.scan("all")
        self.assertFalse(list(self.extra.groups()))

    def test_dsh_fork_does_not_replay_parent_calls(self):
        log = self.sessions/"session.v3.jsonl"
        log.write_bytes(lines(dict(dsh_header(), isSeeded=True)) + start() + finish() +
                        lines(dsh_event(5, "session/end-seed", inherited=True),
                              dsh_event(6, "turn/start", turn=2),
                              dsh_event(7, "turn/end", turn=2, reason={"kind":"aborted"})))
        self.extra.scan("all")
        row, data = self.projection()
        self.assertEqual(row["count"], 1)
        self.assertEqual(data["nodes"][0]["state"], "中断")
        self.assertFalse(any(e["dst"] for e in data["events"]))

    def test_store_runtime_filter_imported_session_and_duplicates(self):
        payload = lines(dsh_header()) + start() + finish()
        (self.sessions/"session.v3.jsonl").write_bytes(payload)
        (self.imports/"dsh"/"copy.jsonl").write_bytes(payload)
        (self.imports/"antigravity"/"example.jsonl").write_bytes(
            lines(dict(event="init", conversation_id="example", init=dict(cwd="/example")),
                  dict(event="result", result=dict(conversation_id="example", status="SUCCESS"))))
        with patch.multiple(monitor, HOME=self.root/"codex", CLAUDE_HOME=self.root/"claude", RUNTIME="all"):
            store = monitor.Store()
            store.scan()
            self.assertCountEqual([r["runtime"] for r in store.rows], ["antigravity", "dsh"])
            all_data = json.loads(monitor.dashboard(store, "@all:"))
            self.assertEqual(len(all_data["clusters"]), 2)
            self.assertNotIn("PRIVATE", json.dumps(all_data))
            with patch.object(monitor, "RUNTIME", "antigravity"):
                store.scan()
                self.assertEqual([r["runtime"] for r in store.rows], ["antigravity"])
            with patch.object(monitor, "RUNTIME", "dsh"):
                store.scan()
                self.assertEqual([r["runtime"] for r in store.rows], ["dsh"])

    def test_dsh_separate_compressed_frames(self):
        try:
            from compression import zstd
        except ImportError:
            self.skipTest("Python build lacks compression.zstd")
        log = self.sessions/"session.v3.jsonl.zstd"
        compressed = zstd.compress(finish(), options={zstd.CompressionParameter.checksum_flag: 1})
        log.write_bytes(zstd.compress(lines(dsh_header())) + zstd.compress(start()) + compressed[:-1])
        self.extra.scan("dsh")
        self.assertTrue(self.projection()[0]["active"])
        with log.open("ab") as fp:
            fp.write(compressed[-1:])
        self.extra.scan("dsh")
        self.assertEqual(self.projection()[1]['nodes'][1]['state'], "已返回")

    def test_agy_stream_calls_failure_and_conversation_isolation(self):
        log = self.imports/"antigravity"/"conversation.jsonl"
        tool = dict(name="run_command", parameters={"CommandLine": "dsh -p 'PRIVATE'"})
        log.write_bytes(lines(
            dict(event="init", conversation_id="ag", init=dict(cwd="/example")),
            agy_step(0, "DONE", step_type="user_input"),
            agy_step(1, "ACTIVE", step_type="tool", tool_name="run_command", tool_info=tool),
            agy_step(1, "ACTIVE", step_type="tool", tool_name="run_command", tool_info=tool),
            dict(event="result", result=dict(conversation_id="wrong", status="SUCCESS"))))
        self.extra.scan("antigravity")
        row, data = self.projection()
        self.assertTrue(row["active"])
        self.assertEqual(row["count"], 2)
        self.assertEqual(data["nodes"][1]["role"], "cli:dsh")
        with log.open("ab") as fp:
            fp.write(lines(
                agy_step(1, "DONE", step_type="tool", tool_name="run_command",
                         tool_info=dict(tool, output="PRIVATE", error={"message":"PRIVATE"})),
                dict(event="result", result=dict(conversation_id="ag", status="ERROR", response="PRIVATE"))))
        self.extra.scan("all")
        self.assertEqual([n["state"] for n in self.projection()[1]["nodes"]], ["失败", "失败"])
        with log.open("ab") as fp:
            fp.write(lines(agy_step(2, "DONE", step_type="user_input"),
                           dict(event="result", result=dict(conversation_id="ag", status="SUCCESS"))))
        self.extra.scan("all")
        self.assertEqual(len({r["id"] for r, _ in self.extra.groups()}), 2)
